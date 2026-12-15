using UnrealBuildTool;
using System.Collections.Generic;
public class SwarmCCGimbalTarget : TargetRules
{
    public SwarmCCGimbalTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Game;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("SwarmCCGimbal");
    }
}
