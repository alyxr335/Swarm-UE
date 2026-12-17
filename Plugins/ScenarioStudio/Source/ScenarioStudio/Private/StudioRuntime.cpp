#include "ScenarioStudioGameMode.h"
#include "StudioValidation.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/FileHelper.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "GameFramework/PlayerController.h"
#include "Engine/GameViewportClient.h"
#include "Engine/Engine.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "UnrealClient.h"

AScenarioStudioGameMode::AScenarioStudioGameMode()
{
    DefaultPawnClass=nullptr;
    HUDClass=AScenarioStudioHud::StaticClass();
    PrimaryActorTick.bCanEverTick=true;
    PrimaryActorTick.bStartWithTickEnabled=true;
}

void AScenarioStudioGameMode::BeginPlay()
{
    Super::BeginPlay();
    SetActorHiddenInGame(false);
    const TCHAR* Args=FCommandLine::Get();
    FParse::Value(Args,TEXT("StudioRoot="),StudioRoot);
    FParse::Value(Args,TEXT("StudioWorkspace="),Workspace);
    bEvidence=FParse::Param(Args,TEXT("StudioEvidence"));
    FPaths::NormalizeDirectoryName(StudioRoot);
    Lens=GetWorld()->SpawnActor<ACameraActor>();
    auto* Cam=Lens->GetCameraComponent();
    Cam->SetFieldOfView(60.f);
    Cam->bConstrainAspectRatio=false;
    Cam->PostProcessSettings.bOverride_MotionBlurAmount=true;
    Cam->PostProcessSettings.MotionBlurAmount=0;
    if(auto* PC=GetWorld()->GetFirstPlayerController())
    {
        PC->bAutoManageActiveCameraTarget=false;
        PC->SetViewTarget(Lens);
        PC->bShowMouseCursor=true;
        PC->SetInputMode(FInputModeGameAndUI().SetHideCursorDuringCapture(false).SetLockMouseToViewportBehavior(EMouseLockMode::DoNotLock));
    }
    SunLight=NewObject<UDirectionalLightComponent>(this);
    SunLight->SetMobility(EComponentMobility::Movable);
    SunLight->SetAtmosphereSunLight(true);
    SunLight->SetDynamicShadowDistanceMovableLight(37000);
    SunLight->SetDynamicShadowCascades(3);
    SunLight->RegisterComponent();
    auto* Sky=NewObject<USkyAtmosphereComponent>(this);
    Sky->SetMobility(EComponentMobility::Movable);
    Sky->RegisterComponent();
    Mist=NewObject<UExponentialHeightFogComponent>(this);
    Mist->SetMobility(EComponentMobility::Movable);
    Mist->RegisterComponent();
    Ambient=NewObject<USkyLightComponent>(this);
    Ambient->SetMobility(EComponentMobility::Movable);
    Ambient->SetWorldLocation({0,0,12000});
    Ambient->SetLowerHemisphereColor(FLinearColor(.112f,.12f,.132f));
    Ambient->RegisterComponent();
    Rain=GetBatch(TEXT("Weather.Rain"),TEXT("Cube"),TEXT("rain"));
    Streamers=GetBatch(TEXT("Weather.Flow"),TEXT("Cube"),TEXT("wind"));
    FString Src,Error;
    TSharedPtr<FJsonObject> Doc;
    FStudioParams Initial;
    if(!FFileHelper::LoadFileToString(Src,*(StudioRoot/TEXT("presets/bridge-medium/scenario.json")))||
        !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Src),Doc)||!ParseStudioScene(Doc,Initial,Error))
    {
        UE_LOG(LogTemp,Error,TEXT("Cannot initialize ScenarioStudio from %s: %s"),*StudioRoot,*Error);
        return;
    }
    BuildScene(Initial);
    LastInteraction=FPlatformTime::Seconds();
    SetView(TEXT("default"));
    StartStudioServer();
}
void AScenarioStudioGameMode::SetView(const FString& Mode)
{
    ViewName=Mode;
    PendingMotion={};
    bDragging=false;
    FVector Eye(98,-140,61);
    Target=FVector(0,0,26.);
    if(Params.Task==1){Eye={32,-103,240}; Target={46,-44,18};}
    if(Params.Task==2){Eye={-50,-165,74};Target={33,0,26};}
    if(Params.Task==3){Eye={-102,-202,155};Target={-8,-24,18};}
    if(Mode==TEXT("top")){Eye={0,-.1,302};Target={0,0,0};}
    else if(Mode==TEXT("pier"))
    {
        // Keep the entire fixed water gauge in frame, including the low-water mark below datum.
        Target={-.38*Params.WaterWidth,-Params.BridgeWidth*.5-2.35,2.8};
        Eye=Target+FVector(5.1,-13.2,1.95);
    }
    else if(Mode==TEXT("under"))
    {
        Eye={2,-38,4.3}; Target={-.34*Params.WaterWidth,6,Params.BridgeHeight*.62};
    }
    else if(Mode==TEXT("focus"))
    {
        if(const auto* O=Params.Objects.FindByPredicate([&](const auto& Obj){return Obj.Id==Selected;}))
        {
            Target={O->X,O->Y,O->Z+.45*O->H};
            Eye=Target+FVector(.71,-1.52,.64)*FMath::Max(3.,FMath::Max3(O->W,O->H,O->D)*1.28);
        }
        else if(Selected==TEXT("water")){Target={0,-40,0};Eye={19,-93,16};}
        else if(Selected==TEXT("road")){Target={Params.WaterWidth*.5+13,0,2};Eye=Target+FVector(-40,-52,39);}
        else {Eye={54,-80,Params.BridgeHeight+25};}
    }
    Eye=StudioWorld(Eye)*.01;Target=StudioWorld(Target)*.01;
    Radius=(Eye-Target).Size();
    auto R=(Target-Eye).Rotation();
    Yaw=R.Yaw;
    Pitch=R.Pitch;
    PlaceCamera();
}
void AScenarioStudioGameMode::PlaceCamera()
{
    Lens->GetCameraComponent()->SetFieldOfView(60.f);
    FRotator R(Pitch,Yaw,0);
    FVector Eye=Target-R.Vector()*Radius;
    Eye.Z=FMath::Max(Params.WaterLevel+.65,Eye.Z);
    Lens->SetActorLocationAndRotation(Eye*100,(Target-Eye).Rotation());
}
void AScenarioStudioGameMode::CameraInput(float Dt)
{
    auto* PC=GetWorld()->GetFirstPlayerController();
    if(!PC)return;
#if PLATFORM_WINDOWS
    // BeginPlay can run before Slate attaches the native window to the viewport.
    if(!StudioPointer&&!bEvidence)
        if(UGameViewportClient* ViewportClient=GetWorld()->GetGameViewport(); ViewportClient&&ViewportClient->Viewport&&ViewportClient->GetWindow().IsValid())
            StudioPointer=AttachStudioPointer(ViewportClient);
#endif
    if(PC->GetViewTarget()!=Lens)PC->SetViewTarget(Lens);
    if(PC->WasInputKeyJustPressed(EKeys::H))bHideHud=!bHideHud;
    if(PC->WasInputKeyJustPressed(EKeys::V))bShowClimate=!bShowClimate;
    if(Mission.IsAttached())
    {
        if(PC->WasInputKeyJustPressed(EKeys::R))ResetMissionCamera();
    }
    else
    {
        if(PC->WasInputKeyJustPressed(EKeys::One))SetView(TEXT("default"));
        if(PC->WasInputKeyJustPressed(EKeys::Two))SetView(TEXT("top"));
        if(PC->WasInputKeyJustPressed(EKeys::Three))SetView(TEXT("under"));
        if(PC->WasInputKeyJustPressed(EKeys::Four))SetView(TEXT("pier"));
    }
    if(PC->WasInputKeyJustPressed(EKeys::T))PointerMode=(PointerMode+1)%3;
    if(StudioPointer)
    {
        const FStudioMotion Delta=StudioPointer->Consume(PointerMode);
        PendingMotion.Pan+=Delta.Pan;
        PendingMotion.Orbit+=Delta.Orbit;
        PendingMotion.Zoom+=Delta.Zoom;
    }
    else
    {
        // Portable fallback when Windows native input isn't available.
        const bool Orbit=PC->IsInputKeyDown(EKeys::RightMouseButton)||
            (PC->IsInputKeyDown(EKeys::LeftMouseButton)&&(PC->IsInputKeyDown(EKeys::LeftAlt)||PC->IsInputKeyDown(EKeys::RightAlt)));
        float X=0,Y=0;
        const bool Down=(Orbit||PC->IsInputKeyDown(EKeys::LeftMouseButton)||PC->IsInputKeyDown(EKeys::MiddleMouseButton))&&PC->GetMousePosition(X,Y);
        if(Down&&bDragging)
        {
            const auto D=FVector2D(X,Y)-LastPointer;
            if(Orbit)PendingMotion.Orbit+=D;
            else PendingMotion.Pan+=D;
        }
        bDragging=Down;LastPointer={X,Y};
        const int Step=int(PC->WasInputKeyJustPressed(EKeys::MouseScrollUp))-int(PC->WasInputKeyJustPressed(EKeys::MouseScrollDown));
        if(Step)PendingMotion.Wheel(120*Step,false,PC->IsInputKeyDown(EKeys::LeftControl)||PC->IsInputKeyDown(EKeys::RightControl),false,PointerMode);
    }
    if(PendingMotion.Pan.IsZero()&&PendingMotion.Orbit.IsZero()&&PendingMotion.Zoom==0.)return;
    LastInteraction=FPlatformTime::Seconds();

    // A first order response with short settling time preserves sub-frame motion.
    // Consume the residual once it drops below a fraction of a pixel.
    const double A=1.-FMath::Exp(-FMath::Clamp(double(Dt),.001,.12)/.033);
    auto StepPixels=[A](FVector2D& Pending){
        const auto Step=Pending*(Pending.SizeSquared()<.01?1.:A);
        Pending-=Step;
        return Step;
    };
    const auto Pan=StepPixels(PendingMotion.Pan), Turn=StepPixels(PendingMotion.Orbit);
    const double LogStep=PendingMotion.Zoom*(FMath::Abs(PendingMotion.Zoom)<.00015?1.:A);
    PendingMotion.Zoom-=LogStep;
    int32 W=0,H=0;
    PC->GetViewportSize(W,H);
    if(W<=0||H<=0)return;
    if(Mission.IsAttached())
    {
        const bool Onboard=Mission.Camera==TEXT("onboard");
        const double Gain=Onboard?OnboardFov/60.:1.;
        CameraTurn=FRotator::NormalizeAxis(CameraTurn+Turn.X*.246*Gain);
        CameraTilt=FMath::Clamp(CameraTilt-Turn.Y*.223*Gain,-150.,150.);
        if(Onboard)OnboardFov=FMath::Clamp(OnboardFov*FMath::Exp(-LogStep),20.,100.);
        else
        {
            ChaseDistance=FMath::Clamp(ChaseDistance*FMath::Exp(-LogStep),2.,36.);
            ChaseOffset+=(-Lens->GetActorRightVector()*Pan.X+Lens->GetActorUpVector()*Pan.Y)*(1.1547*ChaseDistance/W);
            ChaseOffset=ChaseOffset.GetClampedToMaxSize(.29*ChaseDistance);
        }
        return;
    }
    const double PixelScale=2.*Radius*FMath::Tan(FMath::DegreesToRadians(double(Lens->GetCameraComponent()->FieldOfView)*.5))/FMath::Max(1,W);
    Target+=(-Lens->GetActorRightVector()*Pan.X+Lens->GetActorUpVector()*Pan.Y)*PixelScale;
    Target.Z=FMath::Clamp(Target.Z,0.,200.);
    Target.X=FMath::Clamp(Target.X,-460.,460.);
    Target.Y=FMath::Clamp(Target.Y,-460.,460.);
    Yaw=FRotator::NormalizeAxis(Yaw+Turn.X*.246);
    if(Turn.Y!=0.)Pitch=FMath::Clamp(Pitch-Turn.Y*.223,-89.98,18.);
    Radius=FMath::Clamp(Radius*FMath::Exp(-LogStep),1.,760.);
    ViewName=TEXT("free");
    PlaceCamera();
}
void AScenarioStudioGameMode::WeatherFrame(float Dt)
{
    if(bPlaying&&Mission.Tracks.IsEmpty())Seconds+=Dt;
    const bool RainViewChanged=Params.Rain()>0&&(!RainEye.Equals(Lens->GetActorLocation(),15.)||
        !RainForward.Equals(Lens->GetActorForwardVector(),.012));
    if(WeatherLast>=0 && Seconds>=WeatherLast && Seconds-WeatherLast<.04 && !RainViewChanged)return;
    RainEye=Lens->GetActorLocation();
    RainForward=Lens->GetActorForwardVector();
    WeatherLast=Seconds;
    const double A=FMath::DegreesToRadians(Params.Direction);
    const FVector Flow(FMath::Sin(A),-FMath::Cos(A),0);
    const double Travel=Params.WindTravel(Seconds);
    const double Wind=WindNow();
    if(auto* M=Surface(TEXT("water")))
    {
        M->SetScalarParameterValue(TEXT("Phase"),Seconds);
        // Integrate the gust curve to avoid waves jumping backwards as wind subsides.
        M->SetVectorParameterValue(TEXT("Flow"),FLinearColor(Flow.X*Travel*.13,Flow.Y*Travel*.13-Params.Current*Seconds,Wind*.13));
    }
    if(auto* M=Surface(TEXT("cloud")))
    {
        const float Cover=Params.Weather==TEXT("clear")?.24f:Params.Weather==TEXT("rain")?1.f:.83f;
        M->SetVectorParameterValue(TEXT("Motion"),FLinearColor(Flow.X*Travel,Flow.Y*Travel,Cover));
    }
    TArray<FTransform> Drops,Arrows;
    FRandomStream R(Params.Seed);
    if(Params.Rain()>0)
    {
        FVector V=FVector(0,0,-12)+Flow*Wind;
        const FQuat Rot=V.Rotation().Quaternion();
        const FVector Eye=Lens->GetActorLocation()*.01;
        const int32 Count=FMath::RoundToInt(2300.*FMath::Sqrt(Params.Rain()/60.));
        Drops.Reserve(Count);
        for(int I=0;I<Count;I++)
        {
            const double Dist=4.+R.FRand()*38.;
            const double Cycle=FMath::Frac(R.FRand()+Seconds*1.2);
            const FVector P=Eye+Lens->GetActorForwardVector()*Dist+Lens->GetActorRightVector()*((R.FRand()-.5)*Dist*1.5)+
                Lens->GetActorUpVector()*((R.FRand()-.5)*Dist)+V*(Cycle-.5);
            const bool Sheltered=FMath::Abs(P.Y)<Params.BridgeWidth*.5 && FMath::Abs(P.X)<Params.WaterWidth*.76+20. && P.Z<Params.BridgeHeight;
            if(P.Z>Params.WaterLevel&&!Sheltered)Drops.Emplace(Rot,P*100,FVector(.154,.009,.009));
        }
    }
    if((bPlaying||!Mission.Tracks.IsEmpty())&&Wind>.02)
    {
        for(int I=0;I<18;I++)
        {
            const double Offset=FMath::Fmod(Travel+I*7.,24.)-12;
            const FVector P=FVector((I%3-1)*Params.WaterWidth*.24,18.*(I/3)-48.,Params.WaterLevel+1.8+I%4*.66)+Flow*Offset;
            Arrows.Emplace(Flow.Rotation().Quaternion(),P*100,FVector(.55+Wind*.16,.065,.045));
        }
    }
    auto Send=[](UInstancedStaticMeshComponent* Set,const TArray<FTransform>& T)
    {
        if(T.Num()==Set->GetInstanceCount()){if(T.Num())Set->BatchUpdateInstancesTransforms(0,T,true,true,true);}
        else{Set->ClearInstances();if(T.Num())Set->AddInstances(T,false,true,false);}
    };
    Send(Rain,Drops); Send(Streamers,Arrows);
}
void AScenarioStudioGameMode::Tick(float Dt)
{
    Super::Tick(Dt);
    if(!bBuilt)return;
    CameraInput(Dt);
    MissionFrame(Dt);
    // Keep the web connection responsive even when only the editor is in focus.
    // Limit the dedicated preview process only, never a project editor or PIE.
    if(!bEvidence && GEngine && !StudioRoot.IsEmpty() && !GIsEditor && GetWorld()->GetGameViewport())
    {
        FViewport* VP=GetWorld()->GetGameViewport()->Viewport;
        const bool Idle=VP && !VP->IsForegroundWindow() && !bPlaying && !Mission.bRunning &&
            FPlatformTime::Seconds()-LastInteraction>1.5;
        if(Idle!=bBackgroundCap)
        {
            if(Idle)UserFrameLimit=GEngine->GetMaxFPS();
            GEngine->SetMaxFPS(Idle?(UserFrameLimit>0.f?FMath::Min(12.f,UserFrameLimit):12.f):UserFrameLimit);
            bBackgroundCap=Idle;
        }
    }
    WeatherFrame(Dt);
    const double Time=GetWorld()->GetTimeSeconds();
    if(bSkyDirty&&Time-LastSky>.48){Ambient->RecaptureSky();bSkyDirty=false;LastSky=Time;}
    if(!bEvidence)return;
    if(CaptureWait>0&&--CaptureWait==0)
        FScreenshotRequest::RequestScreenshot(FPaths::ConvertRelativePathToFull(FPaths::ProjectSavedDir()/TEXT("StudioCapture.png")),false,false);
    if(FPaths::FileExists(FPaths::ProjectSavedDir()/FString::Printf(TEXT("Stop-%u"),FPlatformProcess::GetCurrentProcessId())))
        FPlatformMisc::RequestExit(false);
}
