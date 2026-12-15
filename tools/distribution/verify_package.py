#!/usr/bin/env python3
"""Read-only, standard-library QA for a finished SwarmCC distribution folder.

Usage: python verify_package.py <package-root> [--compact]
Exit 0: all required checks passed; exit 1: at least one required check failed.
Warnings do not change the exit code. No application, API, UI, or build is run.
This is an author-side QA utility; recipients do not need Python to run SwarmCC.
"""

import argparse
from datetime import datetime, timezone
from html.parser import HTMLParser
import json
import math
import os
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit


PERSONAL_BINDING = re.compile(r"c:[\\/]+users[\\/]+17842(?:[\\/]|\b)", re.I)
CSS_URL = re.compile(r"url\(\s*(['\"]?)(.*?)\1\s*\)", re.I | re.S)
CSS_IMPORT = re.compile(r"@import\s+(['\"])(.*?)\1", re.I)
TEXT_LIMIT = 4 * 1024 * 1024


def inventory(root):
    """Do not follow junctions/symlinks into a source workspace or another disk."""
    files, links, errors = [], [], []

    def on_error(error):
        errors.append(str(error))

    for current, directories, names in os.walk(root, followlinks=False, onerror=on_error):
        current = Path(current)
        for name in list(directories):
            path = current / name
            if path.is_symlink() or getattr(os.path, "isjunction", lambda _: False)(path):
                directories.remove(name)
                links.append(path)
        for name in names:
            path = current / name
            if path.is_symlink():
                links.append(path)
            else:
                files.append(path)
    return sorted(files), sorted(links), errors


def inside(path, directory):
    try:
        path.resolve().relative_to(directory.resolve())
        return True
    except (ValueError, OSError):
        return False


def text_file(path):
    raw = path.read_bytes()
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("gb18030")


class WebReferences(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.references = []
        self.bases = []

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if value is None:
                continue
            if tag == "base" and name == "href":
                self.bases.append(value)
            elif name in ("src", "href", "xlink:href"):
                self.references.append((self.getpos()[0], value))

    handle_startendtag = handle_starttag


def verify(package_root):
    root = Path(package_root).expanduser().resolve()
    checks = []

    def relative(path):
        try:
            return Path(path).relative_to(root).as_posix()
        except ValueError:
            return str(path)

    def add(identifier, passed, message, severity="required", paths=(), details=None):
        result = {
            "id": identifier,
            "severity": severity,
            "status": "pass" if passed else ("fail" if severity == "required" else "warn"),
            "message": message,
        }
        if paths:
            result["paths"] = [relative(path) for path in paths]
        if details is not None:
            result["details"] = details
        checks.append(result)

    def nonempty(path):
        try:
            return path.is_file() and path.stat().st_size > 0
        except OSError:
            return False

    add("package.root", root.is_dir(), "Package root exists and is a directory.", paths=[root])
    files, links, inventory_errors = inventory(root) if root.is_dir() else ([], [], [])
    add("package.no_external_links", not links, "No symlinks or junctions are needed after extraction.", paths=links)
    add("package.readable", not inventory_errors, "All package directories can be read.", details=inventory_errors)

    runtime = root / "Runtime" / "Windows"
    source = root / "Source" / "SwarmCC-UE"
    runtime_files = [path for path in files if inside(path, runtime)]
    add("runtime.directory", runtime.is_dir(), "Standalone Windows runtime is present.", paths=[runtime])
    add("runtime.launcher", nonempty(runtime / "SwarmCCGimbal.exe"), "Root standalone EXE exists.", paths=[runtime / "SwarmCCGimbal.exe"])
    game_exes = [path for path in runtime_files if path.suffix.lower() == ".exe"
                 and path.name.lower().startswith("swarmccgimbal")
                 and "binaries" in [part.lower() for part in path.relative_to(runtime).parts]
                 and nonempty(path)]
    add("runtime.game_executable", bool(game_exes), "Packaged game EXE exists under Binaries.", paths=game_exes)

    paks = [path for path in runtime_files if path.suffix.lower() == ".pak" and nonempty(path)]
    utocs = [path for path in runtime_files if path.suffix.lower() == ".utoc" and nonempty(path)]
    ucases = [path for path in runtime_files if path.suffix.lower() == ".ucas" and nonempty(path)]
    complete_iostore = [path for path in utocs if nonempty(path.with_suffix(".ucas"))]
    add("runtime.cooked_content", bool(paks or complete_iostore), "Cooked content has a nonempty PAK or a complete UTOC/UCAS pair.", paths=paks + complete_iostore)
    # Global metadata may legitimately be index-only; large data containers can
    # split into name_s1.ucas etc. and still share the original name.utoc.
    orphans = [path for path in utocs if path.stem.lower() != "global"
               and not nonempty(path.with_suffix(".ucas"))]
    for path in ucases:
        index = path.with_suffix(".utoc")
        split_index = path.with_name(re.sub(r"_s[1-9]\d*$", "", path.stem) + ".utoc")
        if not nonempty(index) and not nonempty(split_index):
            orphans.append(path)
    add("runtime.iostore_pairs", not orphans, "Present IoStore data has its index; global index-only and split data containers are allowed.", paths=orphans)

    web_roots = sorted({path.parent for path in runtime_files if path.name.lower() == "index.html" and path.parent.name.lower() == "web"})
    add("runtime.loose_web", bool(web_roots), "Loose Web/index.html is staged outside cooked containers.", paths=web_roots)
    missing_web = []
    reference_count = 0
    base_tags = []

    def check_reference(owner, web_root, line, reference):
        nonlocal reference_count
        reference = reference.strip()
        if not reference or reference.startswith(("#", "//")):
            return
        try:
            uri = urlsplit(reference)
        except ValueError as error:
            missing_web.append({"file": relative(owner), "line": line, "reference": reference, "reason": str(error)})
            return
        if uri.scheme.lower() in ("http", "https", "data", "blob", "mailto", "tel", "javascript"):
            return
        web_path = unquote(uri.path).replace("\\", "/")
        if web_path == "/api" or web_path.startswith("/api/") or web_path.startswith("api/"):
            return
        if not web_path:
            return
        reference_count += 1
        if uri.scheme or "\x00" in web_path:
            missing_web.append({"file": relative(owner), "line": line, "reference": reference, "reason": "Non-portable or invalid local URL."})
            return
        if web_path == "/":
            target = web_root / "index.html"
        elif web_path in ("/terrain.json", "/terrain.jpg"):
            target = web_root.parent / "Data" / web_path.lstrip("/")
        else:
            target = (web_root if web_path.startswith("/") else owner.parent) / web_path.lstrip("/")
            if not inside(target, web_root):
                missing_web.append({"file": relative(owner), "line": line, "reference": reference, "reason": "Reference escapes Web; the static server does not serve parent paths."})
                return
        if not target.is_file():
            missing_web.append({"file": relative(owner), "line": line, "reference": reference, "resolved": relative(target), "reason": "Referenced local file is missing."})

    for web_root in web_roots:
        web_files = [path for path in runtime_files if inside(path, web_root)]
        for path in web_files:
            if path.suffix.lower() not in (".html", ".htm", ".css", ".svg"):
                continue
            try:
                content = text_file(path)
                if path.suffix.lower() in (".html", ".htm", ".svg"):
                    parser = WebReferences()
                    parser.feed(content)
                    for line, reference in parser.references:
                        check_reference(path, web_root, line, reference)
                    if parser.bases:
                        base_tags.append({"file": relative(path), "base": parser.bases})
                for pattern in (CSS_URL, CSS_IMPORT):
                    for match in pattern.finditer(content):
                        check_reference(path, web_root, content.count("\n", 0, match.start()) + 1, match.group(2))
            except (OSError, UnicodeError, ValueError) as error:
                missing_web.append({"file": relative(path), "reason": "Cannot inspect references: " + str(error)})
        # This fetch is created by app.js rather than an HTML src/href attribute.
        terrain_asset = web_root / "assets" / "terrain-elevation.json"
        if not nonempty(terrain_asset):
            missing_web.append({"file": relative(web_root / "app.js"), "reference": "assets/terrain-elevation.json", "reason": "Dynamic DEM fetch target is missing or empty."})
    add("web.local_references", bool(web_roots) and not missing_web,
        "HTML/SVG src/href and CSS url/import targets resolve; API, HTTP and fragment references are ignored.",
        details={"inspectedReferences": reference_count, "missing": missing_web})
    add("web.base_tags", not base_tags, "No HTML base tag changes local URL resolution (base tags require manual review).", severity="warning", details=base_tags)

    terrain_reports = []
    terrain_ok = bool(web_roots)
    for web_root in web_roots:
        terrain_path = web_root.parent / "Data" / "terrain.json"
        image_path = web_root.parent / "Data" / "terrain.jpg"
        report = {"file": relative(terrain_path), "image": relative(image_path)}
        try:
            terrain = json.loads(text_file(terrain_path))
            width, height = terrain.get("width"), terrain.get("height")
            heights = terrain.get("heights")
            grid_ok = (isinstance(width, int) and not isinstance(width, bool) and width >= 2
                       and isinstance(height, int) and not isinstance(height, bool) and height >= 2
                       and isinstance(heights, list) and len(heights) == width * height
                       and all(isinstance(value, (int, float)) and not isinstance(value, bool)
                               and math.isfinite(value) for value in heights))
            geometry_ok = all(isinstance(terrain.get(key), (int, float))
                              and math.isfinite(terrain[key]) and terrain[key] > 0
                              for key in ("widthM", "heightM"))
            datum_ok = isinstance(terrain.get("baseElevationM"), (int, float)) and math.isfinite(terrain["baseElevationM"])
            report.update({"width": width, "height": height, "valid": grid_ok and geometry_ok and datum_ok and nonempty(image_path)})
        except (OSError, UnicodeError, ValueError, TypeError) as error:
            report.update({"valid": False, "reason": str(error)})
        terrain_ok = terrain_ok and report["valid"]
        terrain_reports.append(report)
    add("runtime.terrain", terrain_ok, "Each staged Web folder has sibling Data/terrain.json and terrain.jpg with a valid DEM grid.", details=terrain_reports)

    project = source / "SwarmCCGimbal.uproject"
    project_ok, project_error = False, None
    try:
        data = json.loads(text_file(project))
        project_ok = any(module.get("Name") == "SwarmCCGimbal" and module.get("Type") == "Runtime"
                         for module in data.get("Modules", []))
    except (OSError, UnicodeError, ValueError, TypeError, AttributeError) as error:
        project_error = str(error)
    add("source.project", project_ok, "Source project descriptor declares the SwarmCCGimbal Runtime module.", paths=[project], details=project_error)
    required_source = [source / name for name in (
        "Source/SwarmCCGimbal.Target.cs", "Source/SwarmCCGimbalEditor.Target.cs",
        "Source/SwarmCCGimbal/SwarmCCGimbal.Build.cs", "Source/SwarmCCGimbal/SwarmCCScene.cpp",
        "Config/DefaultEngine.ini", "Config/DefaultGame.ini", "Content/SwarmCC/Map.umap",
        "Content/SwarmCC/M_Terrain.uasset", "Content/SwarmCC/M_Node.uasset",
        "Content/SwarmCC/T_Terrain.uasset", "Content/SwarmCC/T_SandDetail.uasset",
        "Content/SwarmCC/T_SandNormal.uasset", "Web/index.html", "Data/terrain.json",
    )]
    absent_source = [path for path in required_source if not nonempty(path)]
    add("source.build_inputs", not absent_source, "Source, target rules, configuration and essential editable assets are included.", paths=absent_source)
    source_data = [source / "SourceData" / "terrain" / name for name in
                   ("terrain-data.js", "namib-georeferenced.jpg", "terrain-metadata.json")]
    add("source.terrain_inputs", all(nonempty(path) for path in source_data), "Rebuildable source terrain data and attribution metadata are included.", paths=source_data)

    for name in ("Start-Demo.cmd", "Check-Environment.cmd"):
        add("entry." + name.lower(), nonempty(root / name), "Distribution entry script is present: " + name, paths=[root / name])
    docs = [path for path in files if inside(path, root / "docs")
            and path.suffix.lower() in (".md", ".html", ".pdf", ".docx", ".txt") and nonempty(path)]
    add("docs.usage", bool(docs), "User/deployment documentation exists under docs.", paths=docs)
    add("docs.root_readme", nonempty(root / "README.md"), "A root README makes first launch discoverable.", severity="warning", paths=[root / "README.md"])
    prerequisites = [path for path in files if inside(path, root / "Prerequisites")
                     and path.suffix.lower() in (".exe", ".msi") and nonempty(path)]
    add("prerequisites.installer", bool(prerequisites), "An offline runtime prerequisite installer is included under Prerequisites.", paths=prerequisites)

    binding_files, binding_matches, unreadable_text = [], [], []
    for path in files:
        suffix = path.suffix.lower()
        parts = [part.lower() for part in path.relative_to(root).parts]
        is_config = (suffix in (".ini", ".cfg", ".conf", ".uproject", ".uplugin")
                     or "config" in parts and suffix in (".json", ".xml", ".toml", ".yaml", ".yml"))
        if suffix not in (".cmd", ".bat", ".ps1") and not is_config:
            continue
        binding_files.append(path)
        try:
            if path.stat().st_size > TEXT_LIMIT:
                raise ValueError("Text exceeds the 4 MiB inspection limit; inspect manually.")
            for line_number, line in enumerate(text_file(path).splitlines(), 1):
                if PERSONAL_BINDING.search(line):
                    binding_matches.append({"file": relative(path), "line": line_number, "text": line.strip()[:240]})
        except (OSError, UnicodeError, ValueError) as error:
            unreadable_text.append({"file": relative(path), "reason": str(error)})
    add("portability.no_personal_paths", bool(binding_files) and not binding_matches and not unreadable_text,
        "Entry scripts, PowerShell and configuration contain no C:/Users/17842 path binding; binary contents are not scanned.",
        details={"textFilesInspected": len(binding_files), "matches": binding_matches, "unreadable": unreadable_text})
    add("runtime.cook_contents_review", False,
        "Manually verify cooked M_Terrain/M_Node, BasicShapes, overlay material and Chinese HUD font in the finished runtime; this structural check does not inspect binary asset contents or launch the application.",
        severity="warning")

    failed = [item["id"] for item in checks if item["severity"] == "required" and item["status"] != "pass"]
    warnings = [item["id"] for item in checks if item["status"] == "warn"]
    return {
        "schemaVersion": 1,
        "packageRoot": str(root),
        "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
        "scope": "Read-only structural/file-reference checks; no build, network, UI, binary-string scan or application execution.",
        "ok": not failed,
        "summary": {"requiredChecks": sum(item["severity"] == "required" for item in checks),
                    "requiredFailures": len(failed), "warnings": len(warnings)},
        "failedRequiredChecks": failed,
        "warningChecks": warnings,
        "checks": checks,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package_root", help="Finished package root containing Runtime, Source, docs and Prerequisites")
    parser.add_argument("--compact", action="store_true", help="Print one-line JSON")
    args = parser.parse_args()
    try:
        report = verify(args.package_root)
    except Exception as error:
        report = {"schemaVersion": 1, "ok": False, "error": type(error).__name__ + ": " + str(error)}
    print(json.dumps(report, ensure_ascii=True, indent=None if args.compact else 2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
