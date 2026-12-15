using UnrealBuildTool;
public class SwarmCCGimbal : ModuleRules
{
    public SwarmCCGimbal(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputCore", "ProceduralMeshComponent" });
        PrivateDependencyModuleNames.AddRange(new[] { "HTTPServer", "Json", "JsonUtilities", "ImageWrapper", "ImageCore", "RenderCore", "RHI", "Sockets", "SlateCore" });
    }
}
