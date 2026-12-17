#include "StudioMission.h"
#include "ScenarioStudioGameMode.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Engine/StaticMesh.h"

FVector AScenarioStudioGameMode::AircraftPosition(const FStudioObject& O) const
{
    if(const FStudioTrack* Track=Mission.Find(O.Id))return Track->Sample(Mission.Time,Mission.Duration);
    return {O.X,O.Y,O.Z};
}

void AScenarioStudioGameMode::MoveAircraft()
{
    // Aircraft have their own ISMs. Updating just these poses leaves roads, buildings,
    // shadows and the bridge's visibility proxies intact. Never mutate the saved poses.
    FStudioGeometry Fleet;
    for(const FStudioObject& O:Params.Objects)
    {
        if(O.Kind!=TEXT("drone"))continue;
        const FStudioTrack* Track=Mission.Find(O.Id);
        if(Track&&Mission.Camera==TEXT("onboard")&&O.Id==Mission.Focus)continue;
        FStudioObject Pose=O;
        if(Track)
        {
            const FVector At=Track->Sample(Mission.Time,Mission.Duration);
            Pose.X=At.X; Pose.Y=At.Y; Pose.Z=At.Z;
            const FVector Look=Track->Target-At;
            if(Look.SizeSquared2D()>.01)Pose.Yaw=FMath::RadiansToDegrees(FMath::Atan2(Look.X,Look.Y));
        }
        BuildStudioAircraft(Fleet,Pose);
    }
    for(const auto& It:Fleet.Batches)
    {
        FString Mesh,Mat;
        It.Key.Split(TEXT("/"),&Mesh,&Mat);
        auto* Inst=GetBatch(TEXT("Fleet.")+It.Key,Mesh,Mat);
        const auto Bounds=Inst->GetStaticMesh()->GetBounds();
        const FVector Normalizer=FVector(50.)/Bounds.BoxExtent;
        TArray<FTransform> Frames;
        Frames.Reserve(It.Value.Num());
        for(const FTransform& Part:It.Value)
        {
            const FVector Scale=Part.GetScale3D()*Normalizer;
            Frames.Emplace(Part.GetRotation(),Part.GetLocation()-Part.GetRotation().RotateVector(Scale*Bounds.Origin),Scale);
        }
        if(Inst->GetInstanceCount()==Frames.Num())
            Inst->BatchUpdateInstancesTransforms(0,Frames,true,true,true);
        else
        {
            Inst->ClearInstances();
            Inst->AddInstances(Frames,false,true,false);
        }
    }
    bAircraftDirty=false;
}

void AScenarioStudioGameMode::ResetMissionCamera()
{
    CameraTurn=CameraTilt=0.;
    OnboardFov=60.; ChaseDistance=7.;
    ChaseOffset=FVector::ZeroVector;
    PendingMotion={}; bDragging=false;
}

void AScenarioStudioGameMode::AimMissionCamera(const FStudioTrack& Track)
{
    const FVector Aircraft=StudioWorld(Track.Sample(Mission.Time,Mission.Duration))*.01;
    const FVector Look=StudioWorld(Track.Target)*.01-Aircraft;
    FRotator Aim=Look.Rotation();
    Aim.Yaw=FRotator::NormalizeAxis(Aim.Yaw+CameraTurn);
    if(Mission.Camera==TEXT("onboard"))
    {
        // Reproducible angular cue for the camera only. No translation or forces.
        const double D=FMath::DegreesToRadians(Params.Direction);
        const double Wind=WindNow();
        Aim.Yaw+=FMath::RadiansToDegrees(FMath::Sin(4.1*Mission.Time)*Wind*.00050*FMath::Sin(D));
        const double Sway=FMath::Cos(3.3*Mission.Time)*Wind*.00035*FMath::Cos(D);
        Aim.Pitch=FMath::Clamp(Aim.Pitch+CameraTilt-FMath::RadiansToDegrees(Sway),-89.99,89.99);
        Lens->GetCameraComponent()->SetFieldOfView(float(OnboardFov));
        Lens->SetActorLocationAndRotation(Aircraft*100.,Aim);
        return;
    }
    // Trail the selected model with a slight look-ahead, shortening the boom
    // near major structures. This adjusts only the observer, never the aircraft.
    Aim.Pitch=FMath::Clamp(Aim.Pitch*.55-13.+CameraTilt,-80.,24.);
    const FVector Behind=-Aim.Vector();
    double Boom=ChaseDistance;
    FVector Eye=Aircraft+Behind*Boom;
    for(int32 I=0;I<7&&Boom>1.8;++I)
    {
        if(!IsStudioOccluded(Aircraft*100.,Eye*100.))break;
        Boom=FMath::Max(1.8,Boom*.65);
        Eye=Aircraft+Behind*Boom;
    }
    Eye.Z=FMath::Max(Params.WaterLevel+.65,Eye.Z);
    const FVector Framing=Aircraft+ChaseOffset.GetClampedToMaxSize(.29*Boom)+FVector(0,0,.072*Boom);
    Lens->GetCameraComponent()->SetFieldOfView(60.f);
    Lens->SetActorLocationAndRotation(Eye*100.,(Framing-Eye).Rotation());
}

void AScenarioStudioGameMode::MissionFrame(float Dt)
{
    if(!bBuilt||!Lens)return;
    const FStudioTrack* Track=Mission.Find(Mission.Focus);
    const FString Rig=Track&&Mission.IsAttached()?Mission.Camera:FString();
    const bool ChangedRig=LastRig!=Rig||LastFocus!=Mission.Focus;
    if(ChangedRig)
    {
        ResetMissionCamera();
        if(!LastRig.IsEmpty()&&Rig.IsEmpty())PlaceCamera();
        LastRig=Rig; LastFocus=Mission.Focus;
    }
    const bool Moving=Track&&Mission.bRunning;
    if(Track)
    {
        if(Moving)Mission.Time=FMath::Min(Mission.Time+double(Dt),Mission.Duration);
        if(Mission.Time>=Mission.Duration)Mission.bRunning=false;
        // The sky, rain, current and gusts use the same clock, including at pause.
        Seconds=Mission.Time;
    }
    if(bAircraftDirty||ChangedRig||Moving||Dt==0.f)MoveAircraft();
    if(!Rig.IsEmpty())AimMissionCamera(*Track);
}
