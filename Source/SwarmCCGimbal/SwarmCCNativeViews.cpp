#include "SwarmCCScene.h"
#include "Components/SceneCaptureComponent2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Misc/DateTime.h"

namespace
{
double NativeNowMs(){return FDateTime::UtcNow().ToUnixTimestamp()*1000.+FDateTime::UtcNow().GetMillisecond();}
double NativeMonoMs(){return FPlatformTime::Seconds()*1000.;}
}

int32 ASwarmCCScene::FindNativeView(const FString& Id) const
{
    for(int32 I=0;I<NativeViews.Num();I++)if(NativeViews[I].VehicleId==Id)return I;
    return INDEX_NONE;
}

int32 ASwarmCCScene::EnsureNativeView(const FString& Id)
{
    const int32 VI=FindVehicle(Id);if(VI==INDEX_NONE)return INDEX_NONE;
    int32 Index=FindNativeView(Id);
    if(Index!=INDEX_NONE&&NativeCaptures.IsValidIndex(Index)&&NativeCaptures[Index])return Index;
    if(Index==INDEX_NONE)
    {
        Index=NativeViews.Num();
        auto Target=NewObject<UTextureRenderTarget2D>(this,*FString::Printf(TEXT("NativeLastFrame_%s"),*Id));
        Target->ClearColor=FLinearColor(.02f,.05f,.07f,1);
        Target->InitCustomFormat(960,600,PF_B8G8R8A8,false);Target->UpdateResourceImmediate(true);
        NativeTargets.Add(Target);NativeCaptures.Add(nullptr);
        FSwarmNativeView View;View.VehicleId=Id;NativeViews.Add(View);
    }
    // Frozen sources need their retained surface, not a new rendering view state.
    if(!Vehicles[VI].Connected||Vehicles[VI].VideoFrozen)return Index;
    const FName CaptureName=MakeUniqueObjectName(this,USceneCaptureComponent2D::StaticClass(),FName(*FString::Printf(TEXT("NativeLiveCapture_%s"),*Id)));
    auto Capture=NewObject<USceneCaptureComponent2D>(this,CaptureName);
    Capture->SetupAttachment(RootComponent);Capture->RegisterComponent();
    // A channel is a continuously rendered GPU surface. It never uses JPEG/readback.
    Capture->bCaptureEveryFrame=false;Capture->bCaptureOnMovement=false;
    Capture->CaptureSource=ESceneCaptureSource::SCS_FinalColorLDR;
    Capture->bAlwaysPersistRenderingState=true;Capture->LODDistanceFactor=1.5f;
    Capture->PostProcessSettings.bOverride_AutoExposureMethod=true;
    Capture->PostProcessSettings.AutoExposureMethod=EAutoExposureMethod::AEM_Manual;
    Capture->PostProcessSettings.bOverride_AutoExposureApplyPhysicalCameraExposure=true;
    Capture->PostProcessSettings.AutoExposureApplyPhysicalCameraExposure=false;
    Capture->PostProcessSettings.bOverride_AutoExposureBias=true;Capture->PostProcessSettings.AutoExposureBias=0;
    Capture->PostProcessSettings.bOverride_MotionBlurAmount=true;Capture->PostProcessSettings.MotionBlurAmount=0;
    Capture->TextureTarget=NativeTargets[Index];NativeCaptures[Index]=Capture;
    return Index;
}

void ASwarmCCScene::CreateNativeViews()
{
    // Prime the four sources before the demo's first disconnection. Frozen sources
    // then retain their own last GPU frame, even when another source is selected.
    for(int32 I=1;I<Cameras.Num();I++)EnsureNativeView(Cameras[I].VehicleId);
    for(int32 I=0;I<NativeViews.Num();I++)CaptureNativeView(I);
}

void ASwarmCCScene::CaptureNativeView(int32 Index)
{
    if(!NativeViews.IsValidIndex(Index)||!NativeCaptures.IsValidIndex(Index))return;
    auto& Frame=NativeViews[Index];const int32 VI=FindVehicle(Frame.VehicleId);
    if(!Vehicles.IsValidIndex(VI))return;
    const auto& V=Vehicles[VI];Frame.Frozen=!V.Connected||V.VideoFrozen;
    // Crucially, no render occurs on this surface while frozen. Holding only the
    // camera transform would still show moving aircraft and would not be a last frame.
    if(Frame.Frozen||!TerrainReady||!NativeCaptures[Index])return;
    const double Mono=NativeMonoMs();
    if(Frame.CapturedAt>0&&Mono-Frame.LastCapturedMono<30.)return;
    auto Capture=NativeCaptures[Index];
    Capture->HiddenActors.Reset();if(Drones.IsValidIndex(VI))Capture->HiddenActors.Add(Drones[VI]);
    Capture->SetWorldLocationAndRotation((V.Position+FVector(0,0,-.5))*100.,FRotator(V.GimbalPitch,V.Heading+V.GimbalYaw,0));
    Capture->FOVAngle=V.Fov;Capture->CaptureScene();
    if(Frame.LastCapturedMono>0)
    {
        const double Fps=1000./FMath::Max(1.,Mono-Frame.LastCapturedMono);
        Frame.MeasuredFps=Frame.MeasuredFps>0?FMath::Lerp(Frame.MeasuredFps,Fps,.15):Fps;
    }
    Frame.LastCapturedMono=Mono;Frame.CapturedAt=NativeNowMs();Frame.Sequence=++NativeViewSequence;
    Frame.CaptureFov=V.Fov;Frame.CaptureYaw=V.GimbalYaw;Frame.CapturePitch=V.GimbalPitch;
    Frame.CaptureBearing=FMath::Fmod(90.-V.Heading-V.GimbalYaw+720.,360.);
}

void ASwarmCCScene::TickNativeViews()
{
    TSet<int32> ActiveSources;
    // Keep frozen flags current for cached sources without overwriting their images.
    for(auto& Frame:NativeViews){const int32 VI=FindVehicle(Frame.VehicleId);Frame.Frozen=!Vehicles.IsValidIndex(VI)||!Vehicles[VI].Connected||Vehicles[VI].VideoFrozen;}
    if(NativeLayout==TEXT("quad"))
    {
        // A later explicit main-screen selection supersedes an earlier focused
        // video source. Never leave two screens labeling different focused UAVs.
        if(!NativeFocusVehicleId.IsEmpty()&&Vehicles.IsValidIndex(Selected)&&NativeFocusVehicleId!=Vehicles[Selected].Id)
        {
            bool MainInChannels=false;for(int32 I=1;I<Cameras.Num();I++)if(Cameras[I].VehicleId==Vehicles[Selected].Id)MainInChannels=true;
            NativeFocusVehicleId=MainInChannels?Vehicles[Selected].Id:FString();
        }
        bool FocusPresent=NativeFocusVehicleId.IsEmpty();
        for(int32 I=1;I<Cameras.Num();I++)
        {
            const FString Id=Cameras[I].VehicleId;
            if(Id==NativeFocusVehicleId)FocusPresent=true;
            const int32 Index=EnsureNativeView(Id);ActiveSources.Add(Index);CaptureNativeView(Index);
        }
        if(!FocusPresent)NativeFocusVehicleId.Reset();
    }
    // Keep the selected aircraft's camera warm even in overview/follow, so a
    // subsequent link failure can open a genuine last frame rather than a blank.
    else if(Vehicles.IsValidIndex(Selected))
    {const int32 Index=EnsureNativeView(Vehicles[Selected].Id);ActiveSources.Add(Index);CaptureNativeView(Index);}
    // Retain only small color surfaces for previously observed aircraft, not 96
    // heavyweight temporal/Lumen view histories. At most four capture components
    // are active; visiting all 96 aircraft retains about 211 MiB of BGRA pixels.
    for(int32 I=0;I<NativeCaptures.Num();I++)if(NativeCaptures[I]&&(!ActiveSources.Contains(I)||NativeViews[I].Frozen))
    {NativeCaptures[I]->TextureTarget=nullptr;NativeCaptures[I]->DestroyComponent();NativeCaptures[I]=nullptr;}
}

void ASwarmCCScene::SetNativeFocus(const FString& Id)
{
    if(Id.IsEmpty()){NativeFocusVehicleId.Reset();return;}
    bool InChannels=false;for(int32 I=1;I<Cameras.Num();I++)if(Cameras[I].VehicleId==Id)InChannels=true;
    const int32 VI=FindVehicle(Id);if(!InChannels||!Vehicles.IsValidIndex(VI))return;
    // Same contract as a main-screen selection: release the old manual lease so
    // held input cannot continue moving an aircraft after its focus has changed.
    if(Selected!=VI&&!ManualControl.Id.IsEmpty())ReleaseManual();
    Selected=VI;SelectedIndices={VI};NativeFocusVehicleId=Id;NativeLayout=TEXT("quad");Mode=TEXT("gimbal");
    // Both screens now observe this aircraft. Group-command previews and mission
    // members already have frozen scopes and are deliberately left untouched.
    InvalidatePrimary();EnsureNativeView(Id);
}

void ASwarmCCScene::ApplyNativeLayout(const TSharedPtr<FJsonObject>& J,FString& Problem)
{
    FString Layout;
    if(!J->TryGetStringField(TEXT("layout"),Layout)||(Layout!=TEXT("single")&&Layout!=TEXT("quad")))
    {Problem=TEXT("nativeLayout.layout must be single or quad");return;}
    FString Focus;
    if(J->HasField(TEXT("focusVehicleId"))&&!J->TryGetStringField(TEXT("focusVehicleId"),Focus))
    {Problem=TEXT("nativeLayout.focusVehicleId must be a string");return;}
    if(!Focus.IsEmpty())
    {
        bool Found=false;for(int32 I=1;I<Cameras.Num();I++)if(Cameras[I].VehicleId==Focus)Found=true;
        if(Layout!=TEXT("quad")||!Found){Problem=TEXT("Focused source must belong to the four native channels");return;}
    }
    if(ManualControl.Owner==TEXT("native"))ReleaseManual();
    NativeLayout=Layout;NativeFocusVehicleId.Reset();
    if(!Focus.IsEmpty())SetNativeFocus(Focus);
}

void ASwarmCCScene::AppendNativeViewState(const TSharedPtr<FJsonObject>& O) const
{
    O->SetStringField(TEXT("nativeLayout"),NativeLayout);O->SetStringField(TEXT("nativeFocusVehicleId"),NativeFocusVehicleId);
    O->SetStringField(TEXT("nativeVideoTransport"),TEXT("gpu-render-target"));
    TArray<TSharedPtr<FJsonValue>> Channels;
    for(int32 I=1;I<Cameras.Num();I++)
    {
        const FString Id=Cameras[I].VehicleId;const int32 N=FindNativeView(Id),VI=FindVehicle(Id);
        const FSwarmNativeView* Frame=NativeViews.IsValidIndex(N)?&NativeViews[N]:nullptr;
        auto C=MakeShared<FJsonObject>();C->SetNumberField(TEXT("channel"),I);C->SetStringField(TEXT("vehicleId"),Id);
        C->SetNumberField(TEXT("frameSeq"),Frame?Frame->Sequence:0);C->SetNumberField(TEXT("capturedAt"),Frame?Frame->CapturedAt:0);
        C->SetBoolField(TEXT("frozen"),!Vehicles.IsValidIndex(VI)||!Vehicles[VI].Connected||Vehicles[VI].VideoFrozen);
        C->SetBoolField(TEXT("hasFrame"),Frame&&Frame->CapturedAt>0);
        C->SetNumberField(TEXT("frameFovDeg"),Frame?Frame->CaptureFov:0);
        C->SetNumberField(TEXT("frameYawDeg"),Frame?Frame->CaptureYaw:0);
        C->SetNumberField(TEXT("framePitchDeg"),Frame?Frame->CapturePitch:0);
        C->SetNumberField(TEXT("captureFps"),Frame&&!Frame->Frozen&&NativeLayout==TEXT("quad")?Frame->MeasuredFps:0);
        C->SetNumberField(TEXT("width"),960);C->SetNumberField(TEXT("height"),600);
        Channels.Add(MakeShared<FJsonValueObject>(C));
    }
    O->SetArrayField(TEXT("nativeChannels"),Channels);
}
