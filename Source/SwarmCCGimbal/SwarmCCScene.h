#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/HUD.h"
#include "HttpRouteHandle.h"
#include "Dom/JsonObject.h"
#include "SwarmCCScene.generated.h"

class UProceduralMeshComponent;
class USceneCaptureComponent2D;
class UTextureRenderTarget2D;
class UCameraComponent;
class UFont;
class IHttpRouter;
struct FHttpServerRequest;
struct FHttpServerResponse;

struct FSwarmInputPreferences
{
    double MoveSpeed=8, LiftSpeed=8, TurnRate=60, TapDegrees=2;
    double DragScale=.18, ZoomStep=5, ZoomRate=30;
    bool bCameraWASD=false;
};

struct FSwarmHeldAxis
{
    int32 Direction=0;
    double HeldSeconds=0;
    double Advance(int32 Next, double Dt, double Tap, double Rate);
};

struct FSwarmVehicle
{
    FString Id, Group, Squad;
    FVector Position = FVector::ZeroVector, LastPosition = FVector::ZeroVector;
    double Heading = 0, LastHeading = 0, TelemetryAt = 0, Battery = 90;
    double GimbalYaw = 0, GimbalPitch = -35, Fov = 70;
    bool Connected = true, VideoFrozen = false;
    FVector HomePosition = FVector::ZeroVector, Velocity = FVector::ZeroVector;
    FString FlightState = TEXT("hover"), TaskStatus = TEXT("idle"), ExecutionId;
    TArray<FVector> Route;
    int32 WaypointIndex = 0;
    double SpeedMps = 5, RouteTotalM = 0, RouteDoneM = 0;
};
struct FSwarmCamera
{
    FString Key, VehicleId;
    TArray<uint8> Jpeg;
    int64 Sequence = 0;
    double CapturedAt = 0;
    bool Frozen = false;
    FVector CapturePosition = FVector::ZeroVector;
    FRotator CaptureRotation = FRotator::ZeroRotator;
    double CaptureFov = 70;
    double LastRequestedAt = 0, LastCapturedMono = 0, MeasuredFps = 0;
};
struct FSwarmNativeView
{
    FString VehicleId;
    int64 Sequence = 0;
    double CapturedAt = 0, LastCapturedMono = 0, MeasuredFps = 0;
    double CaptureFov = 70, CaptureYaw = 0, CapturePitch = -35, CaptureBearing = 0;
    bool Frozen = false;
};
struct FSwarmAlert
{
    FString Id, VehicleId, Type, Severity, Message;
    double OccurredAt = 0, Priority = 0;
    bool Acknowledged = false;
};
struct FSwarmReceipt
{
    FString Fingerprint, Body;
};
struct FSwarmExecutionMember
{
    FString Status = TEXT("executing");
    double ProgressPct = 0;
    int32 WaypointIndex = 0;
};
struct FSwarmExecution
{
    FString Id, Kind, PlanId;
    double AppliedAt = 0, StartedAt = 0, SpeedMps = 5;
    TArray<int32> Members;
    TMap<int32, FSwarmExecutionMember> Results;
};
struct FSwarmManualControl
{
    int32 VehicleIndex = INDEX_NONE;
    FString Id, Owner;
    int64 InputSeq = 0;
    double ExpiresAt = 0;
};

// Frozen command/mission inputs are kept separate from the vehicles they drive.
struct FSwarmGroupResult
{
    FString Status = TEXT("pending"), Reason, ExecutionId;
    double ProgressPct = 0;
};
struct FSwarmGroupCommand
{
    FString Id, Operation, PlanId, Status = TEXT("preview");
    TArray<int32> Members;
    TArray<FVector> Route;
    TMap<int32, FSwarmGroupResult> Results;
    double AppliedAt = 0, SpeedMps = 5, CreatedAt = 0, ConfirmedAt = 0;
};
struct FSwarmMissionNode
{
    FString Id, Type, PlanId, Status = TEXT("pending"), Reason, ExecutionId;
    TArray<FString> DependsOn;
    TArray<int32> Members;
    TArray<FVector> Route;
    double AppliedAt = 0, SpeedMps = 5, Yaw = 0, Pitch = -35, Fov = 70;
    double WaitSeconds = 1, WaitRemaining = 1, ProgressPct = 0;
};
struct FSwarmMission
{
    FString Id, Name, Status = TEXT("draft");
    int32 Revision = 0;
    TArray<FSwarmMissionNode> Nodes;
    TMap<int32, TArray<FSwarmMissionNode>> Versions;
    double StartedAt = 0, UpdatedAt = 0;
};

UCLASS()
class SWARMCCGIMBAL_API ASwarmCCScene : public AActor
{
    GENERATED_BODY()
public:
    ASwarmCCScene();
    virtual void BeginPlay() override;
    virtual void Tick(float DeltaSeconds) override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;
private:
    friend class ASwarmCCViewportHUD;
    UPROPERTY() UProceduralMeshComponent* Terrain;
    UPROPERTY() UCameraComponent* ViewCamera;
    UPROPERTY() TArray<TObjectPtr<AActor>> Drones;
    UPROPERTY() TArray<TObjectPtr<USceneCaptureComponent2D>> Captures;
    UPROPERTY() TArray<TObjectPtr<UTextureRenderTarget2D>> Targets;
    UPROPERTY() TArray<TObjectPtr<USceneCaptureComponent2D>> NativeCaptures;
    UPROPERTY() TArray<TObjectPtr<UTextureRenderTarget2D>> NativeTargets;
    TArray<FSwarmNativeView> NativeViews;
    FString NativeLayout = TEXT("single"), NativeFocusVehicleId;
    int64 NativeViewSequence = 0;
    UPROPERTY() TArray<TObjectPtr<UProceduralMeshComponent>> PlanMeshes;
    TSharedPtr<IHttpRouter> Router;
    TArray<FHttpRouteHandle> Routes;
    FDelegateHandle StaticHandle;
    TArray<FSwarmVehicle> Vehicles;
    TArray<int32> SelectedIndices;
    TArray<FSwarmCamera> Cameras;
    TMap<FString, FSwarmCamera> LastVehicleFrames;
    TArray<FSwarmAlert> Alerts;
    TMap<FString, FSwarmReceipt> Receipts;
    TArray<FString> ReceiptOrder;
    TSet<FString> ExpiredReceiptIds;
    TMap<FString, TSharedPtr<FJsonObject>> Plans;
    TMap<FString, FSwarmExecution> Executions;
    TMap<FString, FSwarmGroupCommand> GroupCommands;
    TMap<FString, FSwarmMission> Missions;
    FSwarmManualControl ManualControl;
    TArray<double> Heights;
    int32 TerrainWidth = 0, TerrainHeight = 0, Selected = 18;
    double WidthM = 13326, HeightM = 8884, BaseElevationM = 0;
    double MinX = 0, MinY = 0, MaxX = 0, MaxY = 0;
    double SimTime = 0, CaptureTimer = 0, StateSequence = 0;
    double StartedAt = 0;
    double NativeFrameMs = 0;
    FString NativeSourceId;
    FVector NativeSourcePosition = FVector::ZeroVector;
    FRotator NativeSourceRotation = FRotator::ZeroRotator;
    double NativeSourceFov = 70, NativeSourceAt = 0;
    bool Running = true, TerrainReady = false, InitialFaultApplied = false;
    bool PlansDirty = true;
    FString Session, Mode = TEXT("overview"), TerrainError;
    FVector FreePosition = FVector(0, -1600, 1200);
    FRotator FreeRotation = FRotator(-30, 90, 0);
    int32 CaptureCursor = 0;
    int64 NextFrameSequence = 0;
    bool HadNativeFocus = false, NativeMoving = false, NativeHUDGesture = false;
    bool NativeInputConfigured = false;
    bool LoadTerrain();
    double Ground(double EastM, double NorthM) const;
    FVector MapPoint(double X, double Y, double Agl) const;
    void SpawnVehicles();
    void UpdateVehicles(float DeltaSeconds = 0);
    FSwarmInputPreferences InputPrefs;
    bool bInputHelpOpen=false, bPreferenceSaveFailed=false, bWaitForNeutral=false;
    bool bLastCameraKeys=false, bLastGimbalEnabled=false;
    int32 LastInputVehicle=INDEX_NONE;
    FSwarmHeldAxis YawAxis, PitchAxis, ZoomAxis;
    void ResetNativeKeys();
    void ToggleInputHelp();
    void LoadPreferences();
    bool StorePreferences(const FSwarmInputPreferences& Next);
    void AdjustPreference(int32 Index, int32 Steps);
    void ResetPreferences();
    void UpdateNativeInput(float DeltaSeconds);
    void ReleaseManual();
    void ExpireManual();
    FString AcquireManual(int32 VehicleIndex, const FString& ControlOwner);
    void SetTaskStatus(int32 VehicleIndex, const FString& Status);
    void UpdateExecutionMember(int32 VehicleIndex);
    FString StartExecution(const FString& Kind,const FString& PlanId,double AppliedAt,const TArray<int32>& Members,const TArray<FVector>& Route,double SpeedMps);
    void CreateCaptures();
    void UpdateCamera(int32 Index, bool ForCapture = false);
    void CaptureOne(int32 Index);
    void StartHttp();
    TSharedPtr<FJsonObject> State() const;
    TUniquePtr<FHttpServerResponse> Command(const FHttpServerRequest& Request);
    TUniquePtr<FHttpServerResponse> Frame(const FHttpServerRequest& Request);
    bool ServeStatic(const FHttpServerRequest& Request, const TFunction<void(TUniquePtr<FHttpServerResponse>&&)>& Complete);
    void SetLink(int32 Index, bool Connected);
    void AddAlert(const FString& Id, const FString& VehicleId, const FString& Type, const FString& Severity, const FString& Message, double Priority);
    void DrawPlans();
    int32 FindVehicle(const FString& Id) const;
    void InvalidatePrimary();
    void MarkSourceFrozen(const FString& Id);
    bool ReadTaskMembers(const TSharedPtr<FJsonObject>& J, TArray<int32>& Members, FString& Problem, bool AllowEmpty = false) const;
    bool ReadTaskRoute(const TSharedPtr<FJsonObject>& J, const TArray<int32>& Members, FString& PlanId, double& AppliedAt, double& Speed, TArray<FVector>& Route, FString& Problem) const;
    bool ReadMissionNodes(const TSharedPtr<FJsonObject>& J, TArray<FSwarmMissionNode>& Nodes, FString& Problem) const;
    void HandleTaskCommand(const FString& Kind, const TSharedPtr<FJsonObject>& J, FString& Problem, FString& Code, bool& Accepted, TSharedPtr<FJsonObject>& Extra);
    void UpdateTasks(float DeltaSeconds);
    void AppendTaskState(const TSharedPtr<FJsonObject>& State) const;
    void StopMission(FSwarmMission& Mission, const FString& Status, const FString& Reason);
    void InterruptMissionsFor(const TArray<int32>& Members, const FString& Reason);
    TArray<FString> CoreTaskHudLines() const;
    void CreateNativeViews();
    void TickNativeViews();
    int32 FindNativeView(const FString& Id) const;
    int32 EnsureNativeView(const FString& Id);
    void CaptureNativeView(int32 Index);
    void AppendNativeViewState(const TSharedPtr<FJsonObject>& State) const;
    void ApplyNativeLayout(const TSharedPtr<FJsonObject>& J, FString& Problem);
    void SetNativeFocus(const FString& Id);
};

UCLASS()
class SWARMCCGIMBAL_API ASwarmCCViewportHUD : public AHUD
{
    GENERATED_BODY()
public:
    virtual void DrawHUD() override;
    bool HandlePointerPress(const FVector2D& Position);
    bool IsPointerOverPanel(const FVector2D& Position) const;
private:
    UPROPERTY() TObjectPtr<UFont> NativeHudFont;
    struct FControlRect { FBox2D Bounds; FName Action; };
    TArray<FControlRect> ControlRects;
    TArray<FBox2D> PanelRects;
};

UCLASS()
class SWARMCCGIMBAL_API ASwarmCCGameMode : public AGameModeBase
{
    GENERATED_BODY()
public:
    ASwarmCCGameMode();
    virtual void BeginPlay() override;
};
