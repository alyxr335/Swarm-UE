using UnrealBuildTool;
using System.Collections.Generic;
public class SwarmCCGimbalEditorTarget : TargetRules
{
    public SwarmCCGimbalEditorTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("SwarmCCGimbal");
    }
}
