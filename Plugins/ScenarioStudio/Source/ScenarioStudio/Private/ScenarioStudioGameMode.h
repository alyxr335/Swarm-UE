#pragma once
#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/HUD.h"
#include "StudioGeometry.h"
#include "StudioMission.h"
#include "StudioPointer.h"
#include "ScenarioStudioGameMode.generated.h"

class ACameraActor;
class UDirectionalLightComponent;
class UPointLightComponent;
class UExponentialHeightFogComponent;
class USkyLightComponent;
class UInstancedStaticMeshComponent;
class UMaterialInstanceDynamic;
class IHttpRouter;
class UFont;
class UStaticMesh;

UCLASS()
class AScenarioStudioHud final : public AHUD
{
    GENERATED_BODY()
public:
    virtual void DrawHUD() override;
    UPROPERTY(Transient) TObjectPtr<UFont> NativeHudFont;
};

UCLASS()
class AScenarioStudioGameMode final : public AGameModeBase
{
    GENERATED_BODY()
public:
    AScenarioStudioGameMode();
    virtual void BeginPlay() override;
    virtual void Tick(float DeltaSeconds) override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
    FStudioParams Params;
    FStudioMission Mission;
    void MissionFrame(float Dt);
    FVector AircraftPosition(const FStudioObject& O) const;
    FString ViewName=TEXT("default"), Selected;
    int32 Revision=0;
    int32 PointerMode=0;
    double WindNow() const { return Params.WindAt(Seconds); }
    bool bPlaying=false,bCompare=false,bHideHud=false,bShowClimate=true;
    bool IsStudioOccluded(FVector From, FVector To) const;
private:
    void MoveAircraft();
    void ResetMissionCamera();
    void AimMissionCamera(const FStudioTrack& Track);
    FString LastRig, LastFocus;
    double CameraTurn=0., CameraTilt=0., ChaseDistance=7., OnboardFov=60.;
    FVector ChaseOffset=FVector::ZeroVector;
    bool bAircraftDirty=true;
    FVector RainEye=FVector::ZeroVector, RainForward=FVector::ZeroVector;
    TArray<FTransform> BridgeSolids, BankSolids;
    void StartStudioServer();
    FString StateJson() const;
    bool Receive(const FString& Input,FString& Error);
    void BuildScene(const FStudioParams& Next);
    void Flush(const FString& Part,const FStudioGeometry& Data);
    void LightScene(bool Force);
    void WeatherFrame(float Dt);
    void SetView(const FString& Mode);
    void CameraInput(float Dt);
    void PlaceCamera();
    UMaterialInstanceDynamic* Surface(const FString& Key);
    UInstancedStaticMeshComponent* GetBatch(const FString& Name, const FString& Shape, const FString& Mat);
    UPROPERTY(Transient) TMap<FString,TObjectPtr<UInstancedStaticMeshComponent>> Batches;
    UPROPERTY(Transient) TMap<FString,TObjectPtr<UMaterialInstanceDynamic>> Surfaces;
    UPROPERTY(Transient) TMap<FString,TObjectPtr<UStaticMesh>> Primitives;
    UPROPERTY(Transient) TObjectPtr<ACameraActor> Lens;
    UPROPERTY(Transient) TObjectPtr<UDirectionalLightComponent> SunLight;
    UPROPERTY(Transient) TArray<TObjectPtr<UPointLightComponent>> Lamps;
    UPROPERTY(Transient) TObjectPtr<USkyLightComponent> Ambient;
    UPROPERTY(Transient) TObjectPtr<UExponentialHeightFogComponent> Mist;
    UPROPERTY(Transient) TObjectPtr<UInstancedStaticMeshComponent> Rain;
    UPROPERTY(Transient) TObjectPtr<UInstancedStaticMeshComponent> Streamers;
    TSharedPtr<IHttpRouter> Router;
    FDelegateHandle Handler;
    TMap<FString,int32> ClientRevisions;
    FString Client, StudioRoot, Workspace;
    FVector Target=FVector::ZeroVector;
    FVector2D LastPointer=FVector2D::ZeroVector;
    TSharedPtr<IStudioPointer> StudioPointer;
    FStudioMotion PendingMotion;
    double LastInteraction=0;
    float UserFrameLimit=0.f;
    bool bBackgroundCap=false;
    bool bDragging=false;
    double Yaw=0, Pitch=0, Radius=0, Seconds=0, WeatherLast=-1, LastSky=-1;
    int32 CaptureWait=0, BridgeUpdates=0, BankUpdates=0;
    bool bBuilt=false,bEvidence=false,bSkyDirty=false;
};
