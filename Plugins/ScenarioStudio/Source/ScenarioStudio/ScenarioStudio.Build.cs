using UnrealBuildTool;
public class ScenarioStudio : ModuleRules
{
    public ScenarioStudio(ReadOnlyTargetRules target) : base(target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new [] { "Core", "CoreUObject", "Engine" });
        PrivateDependencyModuleNames.AddRange(new [] { "InputCore", "HTTPServer", "Json", "Sockets", "RenderCore", "RHI", "Projects", "Slate", "SlateCore", "ApplicationCore" });
        if (Target.Platform == UnrealTargetPlatform.Win64)
            PublicSystemLibraries.AddRange(new [] { "ole32.lib", "user32.lib" });
    }
}
