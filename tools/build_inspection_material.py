"""Build the optional inspection material in UE. Uses the three existing textures.
Run once via UnrealEditor-Cmd -run=pythonscript. Does not rebuild the map or DEM.
"""
import unreal

FOLDER = "/Game/SwarmCC"
NAME = "M_InspectionSurface"
lib = unreal.MaterialEditingLibrary
assets = unreal.EditorAssetLibrary
if assets.does_asset_exist(FOLDER + "/" + NAME):
    raise RuntimeError("Inspection material already exists. Refusing to overwrite it.")
satellite, sand, normal = [unreal.load_asset(FOLDER + "/" + name)
                           for name in ("T_Terrain", "T_SandDetail", "T_SandNormal")]
if not all((satellite, sand, normal)):
    raise RuntimeError("Missing original map or CC0 surface textures")
material = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
    NAME, FOLDER, unreal.Material, unreal.MaterialFactoryNew())


def node(kind, x, y, **properties):
    expr = lib.create_material_expression(material, getattr(unreal, "MaterialExpression" + kind), x, y)
    for key, value in properties.items():
        expr.set_editor_property(key, value)
    return expr


def wire(src, target, pin="", output=""):
    if not lib.connect_material_expressions(src, output, target, pin):
        raise RuntimeError("Material pin connection failed on " + str(target) + " / " + pin)


def op(kind, a, b, x, y):
    out = node(kind, x, y)
    wire(a, out, "A")
    if isinstance(b, (int, float)):
        out.set_editor_property("const_b", float(b))
    else:
        wire(b, out, "B")
    return out


def fade(depth, cm, x, y):
    smooth = node("Saturate", x + 190, y)
    wire(op("Multiply", depth, 1.0 / cm, x, y), smooth)
    inv = node("OneMinus", x + 355, y)
    wire(smooth, inv)
    return inv


def connect_output(expr, pin):
    if not lib.connect_material_property(expr, "", pin):
        raise RuntimeError("Cannot connect " + str(pin))


# Preserve the georeferenced base colour and all vertex coordinates. The two
# signed detail bands have roughly zero mean in linear light. The second band
# breaks the visible repetition of the original 30 m sand tile at oblique views.
base = node("TextureSampleParameter2D", -850, -480, texture=satellite, parameter_name="TerrainTexture")
world = node("WorldPosition", -2450, 0)
xy = node("ComponentMask", -2210, 0, r=True, g=True, b=False, a=False)
wire(world, xy)
depth = node("PixelDepth", -1950, 960)


def band(period, strength, fade_cm, y):
    uv = op("Multiply", xy, 1.0 / period, -1950, y)
    sample = node("TextureSampleParameter2D", -1740, y, texture=sand, parameter_name="SandSurfaceDetail")
    wire(uv, sample, "UVs")
    grey = node("Desaturation", -1470, y)
    wire(sample, grey, output="RGB")
    wire(node("Constant", -1660, y + 295, r=1.0), grey, "Fraction")
    centered = op("Add", grey, -.25, -1250, y)
    contrast = op("Multiply", centered, strength, -1050, y)
    weight = fade(depth, fade_cm, -1400, y + 245)
    return uv, weight, op("Multiply", contrast, weight, -785, y)


fine_uv, near, fine = band(3000., 6.5, 100000., 0)
_, _, broad = band(13700., 9., 305000., 540)
factor = op("Add", op("Add", fine, broad, -560, 160), 1.0, -360, 160)
# Bound the brightness variation to keep bright flats and dark slopes readable.
limit = node("Clamp", -162, 160, min_default=.52, max_default=1.48)
wire(factor, limit)
colour = node("Multiply", 66, -155)
wire(base, colour, "A", "RGB")
wire(limit, colour, "B")
connect_output(colour, unreal.MaterialProperty.MP_BASE_COLOR)

bump = node("TextureSampleParameter2D", -960, 1260, texture=normal, parameter_name="SandNormal",
            sampler_type=unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
wire(fine_uv, bump, "UVs")
mix = node("LinearInterpolate", -135, 1100)
wire(node("Constant3Vector", -550, 945, constant=unreal.LinearColor(0, 0, 1, 1)), mix, "A")
wire(bump, mix, "B", "RGB")
wire(op("Multiply", near, .74, -520, 1340), mix, "Alpha")
connect_output(mix, unreal.MaterialProperty.MP_NORMAL)
connect_output(node("Constant", 70, 650, r=1.0), unreal.MaterialProperty.MP_ROUGHNESS)
lib.recompile_material(material)
if not assets.save_loaded_asset(material, only_if_is_dirty=False):
    raise RuntimeError("Could not save new inspection material")
unreal.log("SWARM_INSPECTION_SURFACE_READY")
