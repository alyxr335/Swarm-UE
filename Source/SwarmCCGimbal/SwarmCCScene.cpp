#include "SwarmCCScene.h"
#include "ProceduralMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/SceneCaptureComponent2D.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Camera/CameraComponent.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "Engine/Canvas.h"
#include "Engine/GameViewportClient.h"
#include "EngineUtils.h"
#include "InputCoreTypes.h"
#include "HAL/PlatformTime.h"
#include "HAL/FileManager.h"
#include "GameFramework/PlayerController.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/Material.h"
#include "HttpServerModule.h"
#include "HttpServerResponse.h"
#include "HttpServerRequest.h"
#include "IHttpRouter.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/DateTime.h"
#include "ImageUtils.h"
#include "UnrealClient.h"
#include "DrawDebugHelpers.h"

namespace
{
double NowMs() { return double(FDateTime::UtcNow().GetTicks() - FDateTime(1970,1,1).GetTicks()) / ETimespan::TicksPerMillisecond; }
double MonoMs() { return FPlatformTime::Seconds()*1000.; }
FString JsonString(const TSharedPtr<FJsonObject>& O) { FString S; auto W=TJsonWriterFactory<>::Create(&S); FJsonSerializer::Serialize(O.ToSharedRef(),W); return S; }
TSharedPtr<FJsonValue> JV(const TSharedPtr<FJsonObject>& O) { return MakeShared<FJsonValueObject>(O); }
TSharedPtr<FJsonObject> Obj() { return MakeShared<FJsonObject>(); }
TArray<TSharedPtr<FJsonValue>> Strings(const TArray<FString>& Items) { TArray<TSharedPtr<FJsonValue>> A; for(const auto& S:Items) A.Add(MakeShared<FJsonValueString>(S)); return A; }
TSharedPtr<FJsonValue> CanonicalValue(const TSharedPtr<FJsonValue>& V)
{
    if(V->Type==EJson::Object)
    {
        auto Result=Obj();TArray<FJsonObject::FStringType> Keys;V->AsObject()->Values.GetKeys(Keys);
        Keys.Sort([](const auto& A,const auto& B){return A.ToView().Compare(B.ToView(),ESearchCase::CaseSensitive)<0;});
        for(const auto& Key:Keys)Result->SetField(Key.ToView(),CanonicalValue(V->AsObject()->Values.FindChecked(Key)));return JV(Result);
    }
    if(V->Type==EJson::Array){TArray<TSharedPtr<FJsonValue>> Items;for(const auto& Item:V->AsArray())Items.Add(CanonicalValue(Item));return MakeShared<FJsonValueArray>(Items);}
    return V;
}
TUniquePtr<FHttpServerResponse> JsonResponse(const FString& S, EHttpServerResponseCodes Code=EHttpServerResponseCodes::Ok)
{
    auto R=FHttpServerResponse::Create(S,TEXT("application/json; charset=utf-8")); R->Code=Code;
    R->Headers.Add(TEXT("Cache-Control"), {TEXT("no-store")}); return R;
}
TUniquePtr<FHttpServerResponse> SwarmHttpError(const FString& Code,const FString& Reason,EHttpServerResponseCodes Status=EHttpServerResponseCodes::BadRequest)
{
    auto O=Obj(); O->SetStringField(TEXT("status"),TEXT("failed")); O->SetStringField(TEXT("errorCode"),Code); O->SetStringField(TEXT("reason"),Reason); return JsonResponse(JsonString(O),Status);
}
FString Header(const FHttpServerRequest& R,const FString& Key)
{
    for(const auto& H:R.Headers) if(H.Key.Equals(Key,ESearchCase::IgnoreCase)&&H.Value.Num()) return H.Value[0]; return TEXT("");
}
bool Number(const TSharedPtr<FJsonObject>& O,const TCHAR* Key,double& V,double Lo,double Hi)
{ return O->HasTypedField<EJson::Number>(Key)&&O->TryGetNumberField(Key,V)&&FMath::IsFinite(V)&&V>=Lo&&V<=Hi; }
bool StringField(const TSharedPtr<FJsonObject>& O,const TCHAR* Key,FString& V)
{ return O->HasTypedField<EJson::String>(Key)&&O->TryGetStringField(Key,V); }
bool BoolField(const TSharedPtr<FJsonObject>& O,const TCHAR* Key,bool& V)
{ return O->HasTypedField<EJson::Boolean>(Key)&&O->TryGetBoolField(Key,V); }
void Exposure(FPostProcessSettings& P)
{
    P.bOverride_AutoExposureMethod=true; P.AutoExposureMethod=EAutoExposureMethod::AEM_Manual;
    P.bOverride_AutoExposureApplyPhysicalCameraExposure=true; P.AutoExposureApplyPhysicalCameraExposure=false;
    P.bOverride_AutoExposureBias=true; P.AutoExposureBias=0;
    P.bOverride_MotionBlurAmount=true; P.MotionBlurAmount=0;
    // Keep the satellite texture warm, but soften its red cast across all views.
    P.bOverride_ColorSaturation=true; P.ColorSaturation=FVector4(1,1,1,.78);
    P.bOverride_ColorGain=true; P.ColorGain=FVector4(.94,1.02,1.09,1);
    P.bOverride_Sharpen=true; P.Sharpen=.45f;
    P.bOverride_VignetteIntensity=true; P.VignetteIntensity=.10f;
}
void ConfigureDesertAtmosphere(UWorld* World)
{
    // The DEM is finite. Restrict aerial haze to distant terrain and the horizon,
    // leaving the first 3.5 km clear for the near cameras. UE distances are cm.
    for (TActorIterator<AExponentialHeightFog> It(World); It; ++It)
    {
        if (auto* Fog=It->GetComponent())
        {
            Fog->SetStartDistance(350000.f);
            Fog->SetFogHeightFalloff(.012f);
            Fog->SetFogDensity(.0009f);
            Fog->SetFogMaxOpacity(.82f);
            Fog->SetFogInscatteringColor(FLinearColor(.32f,.48f,.67f));
        }
    }
    for (TActorIterator<ASkyAtmosphere> It(World); It; ++It)
    {
        if (auto* Sky=It->GetComponent())
            Sky->SetSkyLuminanceFactor(FLinearColor(2.1f,2.3f,2.5f));
    }
}
}

ASwarmCCScene::ASwarmCCScene()
{
    PrimaryActorTick.bCanEverTick=true;
    RootComponent=CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
    Terrain=CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Terrain")); Terrain->SetupAttachment(RootComponent);
    ViewCamera=CreateDefaultSubobject<UCameraComponent>(TEXT("ViewCamera")); ViewCamera->SetupAttachment(RootComponent);
    ViewCamera->bConstrainAspectRatio=false; Exposure(ViewCamera->PostProcessSettings); ViewCamera->PostProcessBlendWeight=1;
}
void ASwarmCCScene::BeginPlay()
{
    Super::BeginPlay(); Session=FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens); StartedAt=NowMs();
    LoadPreferences();
    ConfigureDesertAtmosphere(GetWorld());
    TerrainReady=LoadTerrain();
    if(!TerrainReady) UE_LOG(LogTemp,Error,TEXT("SwarmCC terrain unavailable: %s"),*TerrainError);
    SpawnVehicles(); UpdateVehicles(); CreateCaptures(); CreateNativeViews(); StartHttp();
    AddAlert(TEXT("a19battery"),TEXT("19"),TEXT("battery"),TEXT("P2"),TEXT("电量偏低，23%"),70);
    AddAlert(TEXT("a65battery"),TEXT("65"),TEXT("battery"),TEXT("P2"),TEXT("电量偏低，21%"),60);
    AddAlert(TEXT("a88latency"),TEXT("88"),TEXT("latency"),TEXT("P3"),TEXT("链路延迟偏高，240 ms（演示故障）"),40);
    if(auto PC=GetWorld()->GetFirstPlayerController()) { PC->SetViewTarget(this); PC->bShowMouseCursor=true; }
}
void ASwarmCCScene::EndPlay(const EEndPlayReason::Type Reason)
{
    if(Router) { for(const auto& R:Routes) if(R) Router->UnbindRoute(R); Router->UnregisterRequestPreprocessor(StaticHandle); Router.Reset(); }
    for(auto D:Drones) if(IsValid(D)) D->Destroy();
    Super::EndPlay(Reason);
}
bool ASwarmCCScene::LoadTerrain()
{
    FString S; if(!FFileHelper::LoadFileToString(S,*(FPaths::ProjectDir()/TEXT("Data/terrain.json")))) { TerrainError=TEXT("Data/terrain.json is missing"); return false; }
    TSharedPtr<FJsonObject> O; if(!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S),O)||!O.IsValid()) { TerrainError=TEXT("Invalid terrain JSON"); return false; }
    TerrainWidth=int32(O->GetNumberField(TEXT("width"))); TerrainHeight=int32(O->GetNumberField(TEXT("height")));
    WidthM=O->GetNumberField(TEXT("widthM")); HeightM=O->GetNumberField(TEXT("heightM")); BaseElevationM=O->GetNumberField(TEXT("baseElevationM"));
    const auto& Bounds=O->GetArrayField(TEXT("bounds")); if(Bounds.Num()==4) { MinX=Bounds[0]->AsNumber(); MinY=Bounds[1]->AsNumber(); MaxX=Bounds[2]->AsNumber(); MaxY=Bounds[3]->AsNumber(); }
    const auto& H=O->GetArrayField(TEXT("heights"));
    if(TerrainWidth<2||TerrainHeight<2||H.Num()!=TerrainWidth*TerrainHeight||WidthM<=0||HeightM<=0) { TerrainError=TEXT("Terrain dimensions mismatch"); return false; }
    TArray<FVector> Vertices,Normals; TArray<FVector2D> UV; TArray<int32> Triangles; TArray<FLinearColor> Colors; TArray<FProcMeshTangent> Tangents;
    Heights.Reserve(H.Num()); Vertices.Reserve(H.Num()); UV.Reserve(H.Num());
    for(int32 Y=0;Y<TerrainHeight;Y++) for(int32 X=0;X<TerrainWidth;X++)
    {
        double Z=H[Y*TerrainWidth+X]->AsNumber(); if(!FMath::IsFinite(Z)) { TerrainError=TEXT("Nonfinite terrain elevation"); return false; } Heights.Add(Z);
        double U=double(X)/(TerrainWidth-1),V=double(Y)/(TerrainHeight-1);
        Vertices.Add(FVector((U-.5)*WidthM,(.5-V)*HeightM,Z-BaseElevationM)*100); UV.Add(FVector2D(U,V));
    }
    for(int32 Y=0;Y<TerrainHeight-1;Y++) for(int32 X=0;X<TerrainWidth-1;X++)
    { int32 I=Y*TerrainWidth+X; Triangles.Append({I,I+1,I+TerrainWidth,I+1,I+TerrainWidth+1,I+TerrainWidth}); }
    Normals.Init(FVector::ZeroVector,Vertices.Num());
    // UE front faces use clockwise winding; geometric lighting normals still point above the terrain.
    for(int32 I=0;I<Triangles.Num();I+=3) { int32 A=Triangles[I],B=Triangles[I+1],C=Triangles[I+2]; FVector N=FVector::CrossProduct(Vertices[C]-Vertices[A],Vertices[B]-Vertices[A]); Normals[A]+=N; Normals[B]+=N; Normals[C]+=N; }
    for(auto& N:Normals) N.Normalize();
    Terrain->CreateMeshSection_LinearColor(0,Vertices,Triangles,Normals,UV,Colors,Tangents,false);
    // Material-only variation. Both use the same satellite UVs, geometry and DEM.
    auto* Surface=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/SwarmCC/M_InspectionSurface.M_InspectionSurface"),nullptr,LOAD_NoWarn);
    if(!Surface) Surface=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/SwarmCC/M_Terrain.M_Terrain"));
    if(Surface) Terrain->SetMaterial(0,Surface);
    Terrain->SetCastShadow(true); return true;
}
double ASwarmCCScene::Ground(double East,double North) const
{
    if(Heights.IsEmpty()) return 0;
    double X=FMath::Clamp(East/WidthM+.5,0.0,1.0)*(TerrainWidth-1),Y=FMath::Clamp(.5-North/HeightM,0.0,1.0)*(TerrainHeight-1);
    int32 X0=FMath::Min(int32(X),TerrainWidth-2),Y0=FMath::Min(int32(Y),TerrainHeight-2); double U=X-X0,V=Y-Y0;
    return FMath::Lerp(FMath::Lerp(Heights[Y0*TerrainWidth+X0],Heights[Y0*TerrainWidth+X0+1],U),FMath::Lerp(Heights[(Y0+1)*TerrainWidth+X0],Heights[(Y0+1)*TerrainWidth+X0+1],U),V)-BaseElevationM;
}
FVector ASwarmCCScene::MapPoint(double X,double Y,double Agl) const
{ double E=(X/1600.-.5)*WidthM,N=(.5-Y/1067.)*HeightM; return FVector(E,N,Ground(E,N)+Agl)*100; }
void ASwarmCCScene::SpawnVehicles()
{
    UMaterialInterface* BaseMat=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/SwarmCC/M_Node.M_Node"));
    auto Finish=[&](FLinearColor Tint)
    {
        auto* Mat=BaseMat?UMaterialInstanceDynamic::Create(BaseMat,this):nullptr;
        if(Mat) Mat->SetVectorParameterValue(TEXT("Tint"),Tint);
        return Mat;
    };
    auto* Graphite=Finish(FLinearColor(.028f,.037f,.048f));
    auto* Alloy=Finish(FLinearColor(.28f,.32f,.36f));
    UMaterialInstanceDynamic* GroupTint[]={Finish(FLinearColor(.17f,.48f,.7f)),Finish(FLinearColor(.1f,.6f,.52f))};

    // Build one faceted airframe template, batched by finish. Local axes +X forward, +Z up, cm.
    FProcMeshSection Chassis,Shell,Trim;
    auto Panel=[](FProcMeshSection& S,FVector Center,FVector Half,double Taper=1.,FRotator Rotation=FRotator::ZeroRotator)
    {
        const double X=Half.X,Y=Half.Y,Cut=.58*FMath::Min(X,Y);
        const FVector2D Rim[]={{X,Y-Cut},{X-Cut,Y},{Cut-X,Y},{-X,Y-Cut},
                               {-X,Cut-Y},{Cut-X,-Y},{X-Cut,-Y},{X,Cut-Y}};
        const FQuat Q=Rotation.Quaternion();
        auto Vertex=[&](FVector P,FVector N,FVector T)
        {
            auto& V=S.ProcVertexBuffer.AddDefaulted_GetRef();
            V.Position=Center+Q.RotateVector(P); V.Normal=Q.RotateVector(N);
            V.Tangent=FProcMeshTangent(Q.RotateVector(T),false);
            S.SectionLocalBox+=V.Position;
        };
        FVector Top[8],Bottom[8];
        const uint32 Cap=S.ProcVertexBuffer.Num();
        for(uint32 I=0;I<8;++I)
        {
            Top[I]=FVector(Rim[I]*Taper,Half.Z); Bottom[I]=FVector(Rim[I],-Half.Z);
            Vertex(Top[I],FVector::UpVector,FVector::ForwardVector);
            Vertex(Bottom[I],-FVector::UpVector,FVector::ForwardVector);
            const uint32 K=Cap+2*I;
            if(I>=2) S.ProcIndexBuffer.Append({Cap,K,K-2,Cap+1,K-1,K+1});
        }
        // Separate rim normals keep the bevels crisp under the scene's directional light.
        for(int32 I=0;I<8;++I)
        {
            const int32 J=(I+1)%8;
            const FVector T=(Bottom[J]-Bottom[I]).GetSafeNormal();
            const FVector N=FVector::CrossProduct(T,Top[I]-Bottom[I]).GetSafeNormal();
            const uint32 K=S.ProcVertexBuffer.Num();
            Vertex(Bottom[I],N,T); Vertex(Bottom[J],N,T); Vertex(Top[J],N,T); Vertex(Top[I],N,T);
            S.ProcIndexBuffer.Append({K,K+2,K+1,K,K+3,K+2});
        }
    };
    Panel(Chassis,{0,0,-10},{86,42,14},1.06);
    Panel(Shell,{0,0,10},{90,45,11},.78);
    Panel(Trim,{-22,0,21},{46,13,3},.9);
    Panel(Trim,{-90,0,-6},{3,19,5});
    Panel(Chassis,{74,0,-35},{17,19,15},.85);
    Panel(Shell,{90,0,-35},{12,12,3},1.,FRotator(-90,0,0));
    Panel(Chassis,{94,0,-35},{9,9,2},1.,FRotator(-90,0,0));
    for(int32 X:{-1,1}) for(int32 Y:{-1,1})
    {
        const FVector Hub(X*130,Y*130,0);
        Panel(Chassis,Hub*.5,{92,9,7},.85,FRotator(0,X*Y*45,0));
        Panel(Shell,Hub,{15,15,11},.88);
        Panel(Trim,Hub+FVector(0,0,13),{12,12,2});
        Panel(Chassis,Hub+FVector(0,0,18),{47,5,1.25},.9,FRotator(0,X*Y*45+X*29,0));
        Panel(Shell,Hub+FVector(0,0,19),{6,6,4},.7);
    }
    for(int32 I=0;I<96;I++)
    {
        FSwarmVehicle V; V.Id=FString::FromInt(I+1); V.Group=FString::Chr(TCHAR('A'+I/24)); V.Squad=V.Group+FString::Printf(TEXT("-%d"),(I%24)/6+1); V.Battery=68+(I*7)%29;
        if(I==18) V.Battery=23; if(I==64) V.Battery=21;
        int32 G=I/24,J=I%24;double A=J*2*PI/24.;
        double E=(G%2?1050:-1050)+FMath::Cos(A)*(420+(J%6)*25),N=(G<2?750:-750)+FMath::Sin(A)*(280+(J%4)*20);
        V.Position=FVector(E,N,Ground(E,N)+115+(J%4)*12);V.HomePosition=V.Position;V.Heading=FMath::RadiansToDegrees(A+PI/2);
        Vehicles.Add(V); SelectedIndices.Add(I);
        AActor* D=GetWorld()->SpawnActor<AActor>(); D->Tags.Add(FName(*V.Id));
        auto Root=NewObject<USceneComponent>(D,TEXT("BodyRoot")); D->SetRootComponent(Root); Root->RegisterComponent();
        auto* Airframe=NewObject<UProceduralMeshComponent>(D);
        Airframe->SetCollisionEnabled(ECollisionEnabled::NoCollision);
        Airframe->SetupAttachment(Root);
        Airframe->SetProcMeshSection(0,Chassis);
        Airframe->SetProcMeshSection(1,Shell);
        Airframe->SetProcMeshSection(2,Trim);
        if(BaseMat)
        {
            Airframe->SetMaterial(0,Graphite);
            Airframe->SetMaterial(1,Alloy);
            Airframe->SetMaterial(2,GroupTint[G%2]);
        }
        Airframe->RegisterComponent();
        Drones.Add(D);
    }
}
void ASwarmCCScene::UpdateVehicles(float DeltaSeconds)
{
    ExpireManual();
    const double T=NowMs();
    for(int32 I=0;I<Vehicles.Num();I++)
    {
        auto& V=Vehicles[I];
        if(!Running)V.Velocity=FVector::ZeroVector;
        if(Running&&V.Connected&&DeltaSeconds>0)
        {
            if(ManualControl.VehicleIndex==I&&!ManualControl.Id.IsEmpty())
            {
                // Do not integrate a large catch-up jump after a stalled input/render loop.
                FVector Next=V.Position+V.Velocity*FMath::Min(double(DeltaSeconds),.1);
                Next.X=FMath::Clamp(Next.X,-WidthM*.5+5,WidthM*.5-5);Next.Y=FMath::Clamp(Next.Y,-HeightM*.5+5,HeightM*.5-5);
                double Floor=Ground(Next.X,Next.Y);Next.Z=FMath::Clamp(Next.Z,Floor+5,Floor+500);V.Position=Next;
            }
            else if(V.TaskStatus==TEXT("executing")&&V.Route.IsValidIndex(V.WaypointIndex))
            {
                double Budget=V.SpeedMps*FMath::Min(double(DeltaSeconds),.25);V.Velocity=FVector::ZeroVector;
                while(Budget>0&&V.Route.IsValidIndex(V.WaypointIndex))
                {
                    FVector Delta=V.Route[V.WaypointIndex]-V.Position;double Distance=Delta.Size();double Step=FMath::Min(Budget,Distance);
                    if(Distance>0.001){FVector Direction=Delta/Distance;V.Position+=Direction*Step;V.Velocity=Direction*V.SpeedMps;V.RouteDoneM+=Step;if(Direction.SizeSquared2D()>.001)V.Heading=FMath::RadiansToDegrees(FMath::Atan2(Direction.Y,Direction.X));}
                    Budget-=Step;if(Distance<=Step+.001)V.WaypointIndex++;else break;
                }
                if(V.WaypointIndex>=V.Route.Num()){V.TaskStatus=TEXT("completed");V.FlightState=TEXT("hover");V.Velocity=FVector::ZeroVector;V.RouteDoneM=V.RouteTotalM;}
                UpdateExecutionMember(I);
            }
        }
        Drones[I]->SetActorLocationAndRotation(V.Position*100,FRotator(0,V.Heading,0));
        if(V.Connected) { V.LastPosition=V.Position; V.LastHeading=V.Heading; V.TelemetryAt=T; }
    }
}
void ASwarmCCScene::UpdateExecutionMember(int32 I)
{
    auto& V=Vehicles[I];if(auto* E=Executions.Find(V.ExecutionId))
    {FSwarmExecutionMember M;M.Status=V.TaskStatus;M.ProgressPct=V.RouteTotalM>.001?FMath::Clamp(V.RouteDoneM/V.RouteTotalM*100.,0.,100.):(V.TaskStatus==TEXT("completed")?100:0);M.WaypointIndex=V.WaypointIndex;E->Results.Add(I,M);}
}
void ASwarmCCScene::SetTaskStatus(int32 I,const FString& Status)
{auto& V=Vehicles[I];V.TaskStatus=Status;V.Velocity=FVector::ZeroVector;if(Status!=TEXT("executing"))V.FlightState=TEXT("hover");UpdateExecutionMember(I);}
void ASwarmCCScene::ReleaseManual()
{
    if(Vehicles.IsValidIndex(ManualControl.VehicleIndex)){auto& V=Vehicles[ManualControl.VehicleIndex];V.Velocity=FVector::ZeroVector;V.FlightState=TEXT("hover");}
    ManualControl=FSwarmManualControl();NativeMoving=false;
}
void ASwarmCCScene::ExpireManual()
{if(!ManualControl.Id.IsEmpty()&&MonoMs()>=ManualControl.ExpiresAt)ReleaseManual();}
FString ASwarmCCScene::AcquireManual(int32 I,const FString& ControlOwner)
{
    ExpireManual();if(!ManualControl.Id.IsEmpty()||!Running||!Vehicles[I].Connected)return TEXT("");
    InterruptMissionsFor({I},TEXT("单机手动接管，任务链已停止"));
    auto& V=Vehicles[I];if(V.TaskStatus==TEXT("executing"))SetTaskStatus(I,TEXT("paused"));
    ManualControl.VehicleIndex=I;ManualControl.Id=FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);ManualControl.Owner=ControlOwner;ManualControl.ExpiresAt=MonoMs()+500;
    V.Velocity=FVector::ZeroVector;V.FlightState=TEXT("manual");return ManualControl.Id;
}
FString ASwarmCCScene::StartExecution(const FString& Kind,const FString& PlanId,double AppliedAt,const TArray<int32>& Members,const TArray<FVector>& Route,double SpeedMps)
{
    FSwarmExecution E;E.Id=FGuid::NewGuid().ToString(EGuidFormats::DigitsWithHyphens);E.Kind=Kind;E.PlanId=PlanId;E.AppliedAt=AppliedAt;E.StartedAt=NowMs();E.SpeedMps=SpeedMps;E.Members=Members;
    Executions.Add(E.Id,E);
    for(int32 I:Members)
    {
        if(ManualControl.VehicleIndex==I)ReleaseManual();
        if(Vehicles[I].TaskStatus==TEXT("executing")||Vehicles[I].TaskStatus==TEXT("paused"))SetTaskStatus(I,TEXT("stopped"));
        auto& V=Vehicles[I];V.ExecutionId=E.Id;V.TaskStatus=TEXT("executing");V.FlightState=Kind;V.SpeedMps=SpeedMps;V.Route=Route;
        if(Kind==TEXT("returnHome")){V.Route.Reset();V.Route.Add(V.HomePosition);}
        V.WaypointIndex=0;V.RouteDoneM=0;V.RouteTotalM=0;V.Velocity=FVector::ZeroVector;FVector Previous=V.Position;
        for(auto Point:V.Route){V.RouteTotalM+=FVector::Distance(Previous,Point);Previous=Point;}UpdateExecutionMember(I);
    }
    return E.Id;
}
// One short press always advances one step. A held key then integrates elapsed
// time, independent of the system's key-repeat speed and the render frame rate.
double FSwarmHeldAxis::Advance(int32 Next,double Dt,double Tap,double Rate)
{
    if(Next!=Direction||!Next)
    {
        Direction=Next;
        HeldSeconds=0;
        return Next*Tap;
    }
    constexpr double Delay=.16;
    const double Previous=HeldSeconds;
    HeldSeconds+=FMath::Clamp(Dt,0.,.1);
    return Direction*Rate*(FMath::Max(HeldSeconds,Delay)-FMath::Max(Previous,Delay));
}

namespace
{
struct FSwarmPrefRange
{
    const TCHAR* Name;
    double FSwarmInputPreferences::*Field;
    double Min,Max,Step;
};
constexpr FSwarmPrefRange InputRanges[]={
    {TEXT("moveSpeed"),&FSwarmInputPreferences::MoveSpeed,1,20,1},
    {TEXT("liftSpeed"),&FSwarmInputPreferences::LiftSpeed,1,10,1},
    {TEXT("turnRate"),&FSwarmInputPreferences::TurnRate,5,180,5},
    {TEXT("tapDegrees"),&FSwarmInputPreferences::TapDegrees,.5,10,.5},
    {TEXT("dragScale"),&FSwarmInputPreferences::DragScale,.02,.60,.02},
    {TEXT("zoomStep"),&FSwarmInputPreferences::ZoomStep,1,20,1},
    {TEXT("zoomRate"),&FSwarmInputPreferences::ZoomRate,5,90,5}
};
FString InputFile(){return FPaths::ProjectSavedDir()/TEXT("SwarmCC/InputPreferences.json");}
TSharedPtr<FJsonObject> EncodePreferences(const FSwarmInputPreferences& Pref)
{
    auto Out=Obj();
    for(const auto& Range:InputRanges)Out->SetNumberField(Range.Name,Pref.*Range.Field);
    Out->SetBoolField(TEXT("cameraWASD"),Pref.bCameraWASD);
    return Out;
}
bool DecodePreferences(const TSharedPtr<FJsonObject>& Data,FSwarmInputPreferences& Out)
{
    FSwarmInputPreferences Candidate;
    if(!Data||!BoolField(Data,TEXT("cameraWASD"),Candidate.bCameraWASD))return false;
    for(const auto& Range:InputRanges)
    {
        double Value=0;
        if(!Number(Data,Range.Name,Value,Range.Min,Range.Max))return false;
        const double Units=Value/Range.Step;
        if(!FMath::IsNearlyEqual(Units,FMath::RoundToDouble(Units),.000001))return false;
        Candidate.*Range.Field=Value;
    }
    Out=Candidate;
    return true;
}
}

void ASwarmCCScene::LoadPreferences()
{
    FString Json;
    if(!FFileHelper::LoadFileToString(Json,*InputFile()))return;
    TSharedPtr<FJsonObject> Data;
    if(!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Data)||!DecodePreferences(Data,InputPrefs))
        UE_LOG(LogTemp,Warning,TEXT("SwarmCC input preferences invalid, using defaults"));
}

bool ASwarmCCScene::StorePreferences(const FSwarmInputPreferences& Next)
{
    const FString Path=InputFile(), Temp=Path+TEXT(".tmp");
    auto& Files=IFileManager::Get();
    bPreferenceSaveFailed=!Files.MakeDirectory(*FPaths::GetPath(Path),true)
        ||!FFileHelper::SaveStringToFile(JsonString(EncodePreferences(Next)),*Temp,FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM)
        ||!Files.Move(*Path,*Temp,true);
    if(bPreferenceSaveFailed)return false;
    if(Next.bCameraWASD!=InputPrefs.bCameraWASD)ResetNativeKeys();
    InputPrefs=Next;
    return true;
}
void ASwarmCCScene::ResetPreferences(){StorePreferences(FSwarmInputPreferences{});}
void ASwarmCCScene::AdjustPreference(int32 Index,int32 Steps)
{
    auto Next=InputPrefs;
    constexpr int32 RangeCount=UE_ARRAY_COUNT(InputRanges);
    if(Index==RangeCount)Next.bCameraWASD=!Next.bCameraWASD;
    else if(Index>=0&&Index<RangeCount)
    {
        const auto& R=InputRanges[Index];
        double& Value=Next.*R.Field;
        Value=FMath::Clamp(FMath::RoundToDouble((Value+Steps*R.Step)*100.)/100.,R.Min,R.Max);
    }
    else return;
    StorePreferences(Next);
}

void ASwarmCCScene::ResetNativeKeys()
{
    if(ManualControl.Owner==TEXT("native"))ReleaseManual();
    YawAxis={};PitchAxis={};ZoomAxis={};
    bWaitForNeutral=true;
}
void ASwarmCCScene::ToggleInputHelp()
{
    bInputHelpOpen=!bInputHelpOpen;
    ResetNativeKeys();
}

void ASwarmCCScene::UpdateNativeInput(float DeltaSeconds)
{
    auto PC=GetWorld()->GetFirstPlayerController();auto VC=GetWorld()->GetGameViewport();
    const bool Focus=PC&&VC&&VC->Viewport&&VC->Viewport->HasFocus()&&VC->Viewport->IsForegroundWindow();
    if(!Focus)
    {
        if(HadNativeFocus){ResetNativeKeys();if(PC)PC->FlushPressedKeys();}
        HadNativeFocus=false;NativeHUDGesture=false;return;
    }
    if(!HadNativeFocus){PC->FlushPressedKeys();HadNativeFocus=true;return;}
    auto Down=[PC](const FKey& K){return PC->IsInputKeyDown(K);};
    auto Pressed=[PC](const FKey& K){return PC->WasInputKeyJustPressed(K);};
    if(Pressed(EKeys::F1)||(bInputHelpOpen&&Pressed(EKeys::Escape))){ToggleInputHelp();return;}

    float MouseX=0,MouseY=0;PC->GetMousePosition(MouseX,MouseY);
    auto HUD=Cast<ASwarmCCViewportHUD>(PC->GetHUD());
    const bool OverHUD=HUD&&HUD->IsPointerOverPanel(FVector2D(MouseX,MouseY));
    if(!Down(EKeys::LeftMouseButton))NativeHUDGesture=false;
    const bool WasOpen=bInputHelpOpen;
    if(Pressed(EKeys::LeftMouseButton)&&HUD)
        NativeHUDGesture=HUD->HandlePointerPress(FVector2D(MouseX,MouseY))||OverHUD;
    if(WasOpen||bInputHelpOpen)return;
    if(NativeLayout==TEXT("quad")){ResetNativeKeys();return;}

    auto& V=Vehicles[Selected];
    const bool Gimbal=Mode==TEXT("gimbal");
    const bool CameraKeys=Gimbal&&InputPrefs.bCameraWASD;
    const bool Enabled=Gimbal&&V.Connected&&!V.VideoFrozen;
    // A key held while switching views, targets or WASD assignments must never
    // acquire a different meaning until released.
    if(LastInputVehicle!=Selected||bLastCameraKeys!=CameraKeys||bLastGimbalEnabled!=Enabled)
    {
        ResetNativeKeys();
        LastInputVehicle=Selected;bLastCameraKeys=CameraKeys;bLastGimbalEnabled=Enabled;
    }
    if(Pressed(EKeys::SpaceBar))
    {
        InterruptMissionsFor({Selected},TEXT("原生窗口停止操控，任务链已停止"));
        if(ManualControl.VehicleIndex==Selected)ReleaseManual();
        SetTaskStatus(Selected,TEXT("stopped"));ResetNativeKeys();return;
    }
    if(bWaitForNeutral)
    {
        if(Down(EKeys::W)||Down(EKeys::S)||Down(EKeys::A)||Down(EKeys::D)||Down(EKeys::E)||Down(EKeys::Q)||
           Down(EKeys::Left)||Down(EKeys::Right)||Down(EKeys::Up)||Down(EKeys::Down)||Down(EKeys::Add)||
           Down(EKeys::Subtract)||Down(EKeys::Equals)||Down(EKeys::Hyphen))return;
        bWaitForNeutral=false;
    }
    if(Enabled)
    {
        auto Active=[&](const FKey& K){return Down(K)||Pressed(K);};
        const int32 Turn=(Active(EKeys::Right)||(CameraKeys&&Active(EKeys::D)))-(Active(EKeys::Left)||(CameraKeys&&Active(EKeys::A)));
        const int32 Tilt=(Active(EKeys::Up)||(CameraKeys&&Active(EKeys::W)))-(Active(EKeys::Down)||(CameraKeys&&Active(EKeys::S)));
        const int32 Zoom=(Active(EKeys::Hyphen)||Active(EKeys::Subtract))-(Active(EKeys::Equals)||Active(EKeys::Add));
        double Yaw=YawAxis.Advance(Turn,DeltaSeconds,InputPrefs.TapDegrees,InputPrefs.TurnRate);
        double Pitch=PitchAxis.Advance(Tilt,DeltaSeconds,InputPrefs.TapDegrees,InputPrefs.TurnRate);
        double Fov=ZoomAxis.Advance(Zoom,DeltaSeconds,InputPrefs.ZoomStep,InputPrefs.ZoomRate);
        if(!NativeHUDGesture&&!OverHUD)
        {
            if(Down(EKeys::LeftMouseButton))
            {
                float X=0,Y=0;PC->GetInputMouseDelta(X,Y);
                Yaw+=X*InputPrefs.DragScale;Pitch+=Y*InputPrefs.DragScale;
            }
            Fov+=(Pressed(EKeys::MouseScrollDown)-Pressed(EKeys::MouseScrollUp))*InputPrefs.ZoomStep;
        }
        if(Yaw!=0.||Pitch!=0.||Fov!=0.)
        {
            InterruptMissionsFor({Selected},TEXT("原生云台调整，任务链已停止"));
            V.GimbalYaw=FMath::Clamp(V.GimbalYaw+Yaw,-180.,180.);
            V.GimbalPitch=FMath::Clamp(V.GimbalPitch+Pitch,-90.,20.);
            V.Fov=FMath::Clamp(V.Fov+Fov,20.,100.);
        }
    }
    const FVector Input(CameraKeys?0:Down(EKeys::D)-Down(EKeys::A),
                        CameraKeys?0:Down(EKeys::W)-Down(EKeys::S),Down(EKeys::E)-Down(EKeys::Q));
    if(Input.IsNearlyZero()||!Running||!V.Connected)
    {if(ManualControl.Owner==TEXT("native"))ReleaseManual();return;}
    if(ManualControl.Owner==TEXT("native")&&ManualControl.VehicleIndex!=Selected)ReleaseManual();
    if(ManualControl.Id.IsEmpty())AcquireManual(Selected,TEXT("native"));
    if(ManualControl.Owner==TEXT("native")&&ManualControl.VehicleIndex==Selected)
    {
        V.Velocity=Input.GetClampedToMaxSize(1)*FVector(InputPrefs.MoveSpeed,InputPrefs.MoveSpeed,InputPrefs.LiftSpeed);
        ManualControl.ExpiresAt=MonoMs()+500;ManualControl.InputSeq++;NativeMoving=true;
    }
}
void ASwarmCCScene::CreateCaptures()
{
    TArray<FString> Keys={TEXT("primary"),TEXT("19"),TEXT("20"),TEXT("47"),TEXT("65")};
    for(int32 I=0;I<5;I++)
    {
        auto C=NewObject<USceneCaptureComponent2D>(this); C->SetupAttachment(RootComponent); C->RegisterComponent(); C->bCaptureEveryFrame=false; C->bCaptureOnMovement=false;
        C->CaptureSource=ESceneCaptureSource::SCS_FinalColorLDR; C->LODDistanceFactor=1.5; Exposure(C->PostProcessSettings); C->PostProcessBlendWeight=1;
        auto RT=NewObject<UTextureRenderTarget2D>(this); RT->InitCustomFormat(I==0?960:480,I==0?600:300,PF_B8G8R8A8,false); RT->ClearColor=FLinearColor(.025f,.05f,.07f); RT->UpdateResourceImmediate(true); C->TextureTarget=RT;
        Captures.Add(C); Targets.Add(RT); FSwarmCamera F; F.Key=Keys[I]; F.VehicleId=I?Keys[I]:TEXT("19"); Cameras.Add(F);
    }
}
void ASwarmCCScene::UpdateCamera(int32 Index, bool ForCapture)
{
    if(!Captures.IsValidIndex(Index)) return;
    auto C=Captures[Index]; auto& Frame=Cameras[Index]; int32 VI=Index==0?Selected:FindVehicle(Frame.VehicleId); if(!Vehicles.IsValidIndex(VI)) return;
    auto& V=Vehicles[VI]; FVector Pos; FRotator Rot; double Fov=V.Fov;
    C->HiddenActors.Reset();
    FString CameraMode=Index==0?Mode:TEXT("gimbal");
    if(CameraMode==TEXT("overview"))
    {
        FBox Bounds(ForceInit);for(int32 Member:SelectedIndices)Bounds+=Vehicles[Member].LastPosition;
        FVector Center=Bounds.IsValid?Bounds.GetCenter():V.LastPosition;
        double Radius=FMath::Max(Bounds.IsValid?Bounds.GetExtent().Size():0.,110.);
        // A bounding sphere fitted to the narrower 16:10 vertical field, with a framing margin.
        double Distance=Radius/FMath::Sin(FMath::DegreesToRadians(22.))*1.2;
        // Oblique view differentiates the upper 3D screen from the lower plan map.
        Pos=Center+FVector(-.13,-.91,.39).GetSafeNormal()*Distance;
        Pos.Z=FMath::Max(Pos.Z,Ground(Pos.X,Pos.Y)+60.);
        // Raise only as needed to clear sampled terrain along selected-member sight lines.
        // This protects observation framing; it is not a flight-path collision validator.
        double ClearZ=Pos.Z;
        for(int32 Member:SelectedIndices)
        {
            const FVector Target=Vehicles[Member].LastPosition;
            for(int32 Step=1;Step<20;Step++)
            {
                const double T=double(Step)/20.;const FVector Sample=FMath::Lerp(Pos,Target,T);
                const double Required=Ground(Sample.X,Sample.Y)+12.;
                ClearZ=FMath::Max(ClearZ,(Required-Target.Z*T)/(1.-T));
            }
        }
        Pos.Z=ClearZ;Rot=(Center-Pos).Rotation();Fov=65;
    }
    else if(CameraMode==TEXT("follow"))
    {
        FVector Forward=FRotator(0,V.Heading,0).Vector(); Pos=V.Position-Forward*16+FVector(0,0,6); Rot=(V.Position+Forward*4-Pos).Rotation(); Fov=70;
    }
    else if(CameraMode==TEXT("free")) { Pos=FreePosition; Rot=FreeRotation; Fov=70; }
    else
    {
        bool Frozen=!V.Connected||V.VideoFrozen;
        if(Frozen&&Index==0&&!ForCapture&&NativeSourceId==V.Id&&NativeSourceAt>0) {Pos=NativeSourcePosition;Rot=NativeSourceRotation;Fov=NativeSourceFov;}
        else if(Frozen&&Frame.CapturedAt>0) {Pos=Frame.CapturePosition;Rot=Frame.CaptureRotation;Fov=Frame.CaptureFov;}
        else if(Frozen) {Pos=V.LastPosition+FVector(0,0,-.5);Rot=FRotator(V.GimbalPitch,V.LastHeading+V.GimbalYaw,0);}
        else {Pos=V.Position+FVector(0,0,-.5);Rot=FRotator(V.GimbalPitch,V.Heading+V.GimbalYaw,0);}
        if(Index==0&&!ForCapture&&!Frozen){NativeSourceId=V.Id;NativeSourcePosition=Pos;NativeSourceRotation=Rot;NativeSourceFov=Fov;NativeSourceAt=NowMs();}
        C->HiddenActors.Add(Drones[VI]);
    }
    C->SetWorldLocationAndRotation(Pos*100,Rot); C->FOVAngle=Fov;
    if(Index==0)
    {
        ViewCamera->SetWorldLocationAndRotation(Pos*100,Rot); ViewCamera->FieldOfView=Fov;
        if(auto PC=GetWorld()->GetFirstPlayerController()) {PC->HiddenActors.Reset();if(CameraMode==TEXT("gimbal"))PC->HiddenActors.Add(Drones[VI]);}
    }
}
void ASwarmCCScene::CaptureOne(int32 I)
{
    if(!TerrainReady||!Cameras.IsValidIndex(I)) return;
    auto& F=Cameras[I]; int32 VI=I==0?Selected:FindVehicle(F.VehicleId); const auto& V=Vehicles[VI];
    bool SourceCamera=I>0||Mode==TEXT("gimbal");
    if(SourceCamera&&(!V.Connected||V.VideoFrozen)) { F.Frozen=true; return; }
    UpdateCamera(I,true); Captures[I]->CaptureScene();
    TArray<FColor> Pixels; FReadSurfaceDataFlags Flags(RCM_UNorm); Flags.SetLinearToGamma(false);
    if(!Targets[I]->GameThread_GetRenderTargetResource()->ReadPixels(Pixels,Flags)||Pixels.Num()!=Targets[I]->SizeX*Targets[I]->SizeY) return;
    TArray64<uint8> Encoded; if(!FImageUtils::CompressImage(Encoded,TEXT("jpg"),FImageView(Pixels.GetData(),Targets[I]->SizeX,Targets[I]->SizeY),78)) return;
    double CapturedMono=MonoMs();if(F.LastCapturedMono>0)F.MeasuredFps=1000./FMath::Max(1.,CapturedMono-F.LastCapturedMono);F.LastCapturedMono=CapturedMono;
    F.Jpeg.Reset(Encoded.Num()); F.Jpeg.Append(Encoded.GetData(),int32(Encoded.Num())); F.VehicleId=V.Id; F.Sequence=++NextFrameSequence; F.CapturedAt=NowMs(); F.Frozen=false;
    F.CapturePosition=Captures[I]->GetComponentLocation()/100.;F.CaptureRotation=Captures[I]->GetComponentRotation();F.CaptureFov=Captures[I]->FOVAngle;
    if(SourceCamera) LastVehicleFrames.Add(V.Id,F);
}
void ASwarmCCScene::Tick(float Dt)
{
    Super::Tick(Dt);
    // Login/possession may reset the view after BeginPlay; the observer owns the native viewport.
    if(auto PC=GetWorld()->GetFirstPlayerController())if(PC->GetViewTarget()!=this) {PC->SetViewTarget(this);PC->bShowMouseCursor=true;}
    if(!NativeInputConfigured)if(auto PC=GetWorld()->GetFirstPlayerController())
    {FInputModeGameOnly InputMode;InputMode.SetConsumeCaptureMouseDown(false);PC->SetInputMode(InputMode);PC->bShowMouseCursor=true;if(auto VC=GetWorld()->GetGameViewport()){VC->SetMouseCaptureMode(EMouseCaptureMode::CaptureDuringMouseDown);VC->SetMouseLockMode(EMouseLockMode::LockOnCapture);VC->SetHideCursorDuringCapture(false);}NativeInputConfigured=true;}
    NativeFrameMs=NativeFrameMs==0?Dt*1000:FMath::Lerp(NativeFrameMs,double(Dt)*1000,.08);
    ExpireManual();UpdateNativeInput(Dt);
    if(Running) SimTime+=Dt; UpdateVehicles(Dt); UpdateTasks(Dt); UpdateCamera(0); StateSequence++;
    DrawPlans(); TickNativeViews();
    // Explicit, one-time demonstration fault bootstrap; GET requests never inject failures.
    if(!InitialFaultApplied&&TerrainReady)
    {
        for(int32 I=1;I<Cameras.Num();I++)if(Cameras[I].VehicleId==TEXT("47"))
        {CaptureOne(I);if(!Cameras[I].Jpeg.IsEmpty()){InitialFaultApplied=true;SetLink(46,false);}break;}
    }
    CaptureTimer+=Dt;
    // Native upper-screen rendering is direct. JPEG previews are demand-driven and limited to 2 fps.
    if(CaptureTimer>=.06)
    {
        CaptureTimer=0;double T=MonoMs();
        for(int32 N=0;N<Cameras.Num();N++){int32 I=(CaptureCursor+N)%Cameras.Num();auto& C=Cameras[I];if(C.LastRequestedAt>0&&T-C.LastRequestedAt<2000&&T-C.LastCapturedMono>=500){CaptureOne(I);CaptureCursor=(I+1)%Cameras.Num();break;}}
    }
}
int32 ASwarmCCScene::FindVehicle(const FString& Id) const
{ for(int32 I=0;I<Vehicles.Num();I++) if(Vehicles[I].Id==Id) return I; return INDEX_NONE; }
void ASwarmCCScene::InvalidatePrimary()
{
    if(!Cameras.Num())return;
    const auto& V=Vehicles[Selected];
    // Restore the last frame from this vehicle, retaining its original capture identity/time.
    if(Mode==TEXT("gimbal"))if(const auto* Cached=LastVehicleFrames.Find(V.Id))
    {Cameras[0]=*Cached;Cameras[0].Key=TEXT("primary");Cameras[0].Frozen=Cached->Frozen||!V.Connected||V.VideoFrozen;return;}
    Cameras[0].Jpeg.Reset();Cameras[0].CapturedAt=0;Cameras[0].VehicleId=V.Id;Cameras[0].Frozen=Mode==TEXT("gimbal")&&(!V.Connected||V.VideoFrozen);
}
void ASwarmCCScene::MarkSourceFrozen(const FString& Id)
{
    for(int32 I=0;I<Cameras.Num();I++)if(Cameras[I].VehicleId==Id&&(I>0||Mode==TEXT("gimbal")))Cameras[I].Frozen=true;
    if(auto* Cached=LastVehicleFrames.Find(Id))Cached->Frozen=true;
}
void ASwarmCCScene::AddAlert(const FString& Id,const FString& VehicleId,const FString& Type,const FString& Severity,const FString& Message,double Priority)
{ for(const auto& A:Alerts) if(A.Id==Id) return; FSwarmAlert A; A.Id=Id; A.VehicleId=VehicleId; A.Type=Type; A.Severity=Severity; A.Message=Message; A.Priority=Priority; A.OccurredAt=NowMs(); Alerts.Add(A); }
void ASwarmCCScene::SetLink(int32 I,bool Connected)
{
    Vehicles[I].Connected=Connected; FString Id=Vehicles[I].Id;
    if(!Connected)
    {if(ManualControl.VehicleIndex==I)ReleaseManual();if(Vehicles[I].TaskStatus==TEXT("executing"))SetTaskStatus(I,TEXT("paused"));MarkSourceFrozen(Id);AddAlert(TEXT("link-")+Id,Id,TEXT("link"),TEXT("P1"),TEXT("通信中断，保留最后有效数据"),95); AddAlert(TEXT("position-")+Id,Id,TEXT("position"),TEXT("P2"),TEXT("定位已陈旧，当前位置未知"),80); }
    else Alerts.RemoveAll([&](const FSwarmAlert& A){ return A.VehicleId==Id&&(A.Type==TEXT("link")||A.Type==TEXT("position")); });
}
TSharedPtr<FJsonObject> ASwarmCCScene::State() const
{
    auto O=Obj(); O->SetNumberField(TEXT("schemaVersion"),1); O->SetStringField(TEXT("sessionId"),Session); O->SetStringField(TEXT("source"),TEXT("UE_LOCAL_SIMULATION")); O->SetNumberField(TEXT("serverTime"),NowMs()); O->SetNumberField(TEXT("sequence"),StateSequence); O->SetBoolField(TEXT("running"),Running); O->SetStringField(TEXT("selectedVehicleId"),Vehicles[Selected].Id); O->SetStringField(TEXT("viewMode"),Mode); O->SetBoolField(TEXT("terrainReady"),TerrainReady); O->SetStringField(TEXT("terrainError"),TerrainError);
    TArray<FString> Scope;for(int32 I:SelectedIndices)Scope.Add(Vehicles[I].Id);O->SetArrayField(TEXT("selectedVehicleIds"),Strings(Scope));
    O->SetNumberField(TEXT("nativeFrameMs"),NativeFrameMs);O->SetNumberField(TEXT("smoothedFPS"),NativeFrameMs>0?1000./NativeFrameMs:0);
    O->SetObjectField(TEXT("inputPreferences"),EncodePreferences(InputPrefs));
    O->SetBoolField(TEXT("inputHelpOpen"),bInputHelpOpen);
    O->SetStringField(TEXT("nativeInputHint"),Mode==TEXT("gimbal")&&InputPrefs.bCameraWASD?
        TEXT("WASD / arrows: gimbal; Q/E: down/up; +/-: FOV; Space: stop; F1: help"):
        TEXT("WASD: north/west/south/east; Q/E: down/up; release: hover; Space: stop; gimbal: arrows / drag, +/- or scroll FOV; F1: help"));
    if(!ManualControl.Id.IsEmpty()){auto M=Obj();M->SetStringField(TEXT("vehicleId"),Vehicles[ManualControl.VehicleIndex].Id);M->SetStringField(TEXT("controlId"),ManualControl.Id);M->SetStringField(TEXT("owner"),ManualControl.Owner);M->SetNumberField(TEXT("expiresInMs"),FMath::Max(0.,ManualControl.ExpiresAt-MonoMs()));M->SetNumberField(TEXT("inputSeq"),ManualControl.InputSeq);O->SetObjectField(TEXT("manualControl"),M);}else O->SetField(TEXT("manualControl"),MakeShared<FJsonValueNull>());
    TArray<FString> Channels; for(int32 I=1;I<Cameras.Num();I++) Channels.Add(Cameras[I].Key); O->SetArrayField(TEXT("channels"),Strings(Channels));
    auto Coord=Obj(); Coord->SetStringField(TEXT("axes"),TEXT("X east, Y north, Z up")); Coord->SetStringField(TEXT("unit"),TEXT("m")); Coord->SetNumberField(TEXT("widthM"),WidthM); Coord->SetNumberField(TEXT("heightM"),HeightM); Coord->SetNumberField(TEXT("baseElevationM"),BaseElevationM);
    Coord->SetNumberField(TEXT("originLon"),FMath::RadiansToDegrees((MinX+MaxX)/2/6378137.)); Coord->SetNumberField(TEXT("originLat"),FMath::RadiansToDegrees(2*FMath::Atan(FMath::Exp((MinY+MaxY)/2/6378137.))-PI/2)); O->SetObjectField(TEXT("coordinateFrame"),Coord);
    TArray<TSharedPtr<FJsonValue>> Vs; auto Gs=Obj();
    for(const auto& V:Vehicles)
    {
        auto J=Obj(); double U=V.LastPosition.X/WidthM+.5,W=.5-V.LastPosition.Y/HeightM; J->SetStringField(TEXT("id"),V.Id); J->SetStringField(TEXT("name"),TEXT("UAV ")+V.Id); J->SetStringField(TEXT("groupId"),V.Group); J->SetStringField(TEXT("squadId"),V.Squad); J->SetStringField(TEXT("type"),TEXT("multirotor"));
        J->SetNumberField(TEXT("mapX"),U*1600); J->SetNumberField(TEXT("mapY"),W*1067); J->SetNumberField(TEXT("xM"),V.LastPosition.X); J->SetNumberField(TEXT("yM"),V.LastPosition.Y); J->SetNumberField(TEXT("zM"),V.LastPosition.Z);
        J->SetNumberField(TEXT("lat"),FMath::RadiansToDegrees(2*FMath::Atan(FMath::Exp(FMath::Lerp(MaxY,MinY,W)/6378137.))-PI/2)); J->SetNumberField(TEXT("lon"),FMath::RadiansToDegrees(FMath::Lerp(MinX,MaxX,U)/6378137.));
        J->SetNumberField(TEXT("aglM"),V.LastPosition.Z-Ground(V.LastPosition.X,V.LastPosition.Y)); J->SetNumberField(TEXT("mslM"),V.LastPosition.Z+BaseElevationM); J->SetNumberField(TEXT("yawDeg"),V.LastHeading); J->SetNumberField(TEXT("batteryPct"),V.Battery); J->SetNumberField(TEXT("telemetryAt"),V.TelemetryAt); J->SetStringField(TEXT("linkState"),V.Connected?TEXT("connected"):TEXT("disconnected")); J->SetBoolField(TEXT("videoFrozen"),V.VideoFrozen); Vs.Add(JV(J));
        J->SetStringField(TEXT("flightState"),V.FlightState);J->SetStringField(TEXT("taskStatus"),V.TaskStatus);J->SetStringField(TEXT("executionId"),V.ExecutionId);J->SetNumberField(TEXT("waypointIndex"),V.WaypointIndex);J->SetNumberField(TEXT("progressPct"),V.RouteTotalM>.001?FMath::Clamp(V.RouteDoneM/V.RouteTotalM*100.,0.,100.):(V.TaskStatus==TEXT("completed")?100:0));
        auto Velocity=Obj();Velocity->SetNumberField(TEXT("eastMps"),V.Velocity.X);Velocity->SetNumberField(TEXT("northMps"),V.Velocity.Y);Velocity->SetNumberField(TEXT("upMps"),V.Velocity.Z);J->SetObjectField(TEXT("velocity"),Velocity);
        auto G=Obj(); G->SetNumberField(TEXT("yawDeg"),V.GimbalYaw); G->SetNumberField(TEXT("pitchDeg"),V.GimbalPitch); G->SetNumberField(TEXT("fovDeg"),V.Fov); Gs->SetObjectField(V.Id,G);
    }
    O->SetArrayField(TEXT("vehicles"),Vs); O->SetObjectField(TEXT("gimbals"),Gs);
    auto Cs=Obj(); for(const auto& F:Cameras) { auto J=Obj(); J->SetStringField(TEXT("vehicleId"),F.VehicleId); J->SetNumberField(TEXT("frameSeq"),F.Sequence); J->SetNumberField(TEXT("capturedAt"),F.CapturedAt); J->SetBoolField(TEXT("frozen"),F.Frozen);J->SetNumberField(TEXT("captureFps"),MonoMs()-F.LastCapturedMono<2000?F.MeasuredFps:0);J->SetBoolField(TEXT("previewRequested"),F.LastRequestedAt>0&&MonoMs()-F.LastRequestedAt<2000); Cs->SetObjectField(F.Key,J); } O->SetObjectField(TEXT("cameras"),Cs);
    TArray<TSharedPtr<FJsonValue>> As; TArray<FSwarmAlert> Sorted=Alerts; Sorted.Sort([](const auto& A,const auto& B){if(A.Severity!=B.Severity)return A.Severity<B.Severity;if(A.Priority!=B.Priority)return A.Priority>B.Priority;return FCString::Atoi(*A.VehicleId)<FCString::Atoi(*B.VehicleId);});
    for(const auto& A:Sorted) { auto J=Obj(); J->SetStringField(TEXT("id"),A.Id); J->SetStringField(TEXT("vehicleId"),A.VehicleId); J->SetStringField(TEXT("type"),A.Type); J->SetStringField(TEXT("severity"),A.Severity); J->SetStringField(TEXT("message"),A.Message); J->SetNumberField(TEXT("occurredAt"),A.OccurredAt); J->SetBoolField(TEXT("acknowledged"),A.Acknowledged); J->SetNumberField(TEXT("disposalPriority"),A.Priority); As.Add(JV(J)); } O->SetArrayField(TEXT("alerts"),As);
    auto Cap=Obj(); Cap->SetArrayField(TEXT("viewModes"),Strings({TEXT("overview"),TEXT("follow"),TEXT("gimbal"),TEXT("free")})); Cap->SetNumberField(TEXT("pitchMin"),-90); Cap->SetNumberField(TEXT("pitchMax"),20); Cap->SetNumberField(TEXT("yawMin"),-180); Cap->SetNumberField(TEXT("yawMax"),180); Cap->SetNumberField(TEXT("fovMin"),20); Cap->SetNumberField(TEXT("fovMax"),100); Cap->SetNumberField(TEXT("maxChannels"),4); O->SetObjectField(TEXT("capabilities"),Cap);
    TArray<TSharedPtr<FJsonValue>> Es;
    for(const auto& Pair:Executions)
    {
        const auto& E=Pair.Value;auto J=Obj();J->SetStringField(TEXT("executionId"),E.Id);J->SetStringField(TEXT("kind"),E.Kind);J->SetStringField(TEXT("planId"),E.PlanId);J->SetNumberField(TEXT("appliedAt"),E.AppliedAt);J->SetNumberField(TEXT("startedAt"),E.StartedAt);J->SetNumberField(TEXT("speedMps"),E.SpeedMps);
        bool Active=false,Paused=false,Failed=false,Stopped=false;double Total=0;TArray<TSharedPtr<FJsonValue>> Results;
        for(int32 I:E.Members){const auto& M=E.Results.FindChecked(I);auto R=Obj();R->SetStringField(TEXT("vehicleId"),Vehicles[I].Id);R->SetStringField(TEXT("status"),M.Status);R->SetNumberField(TEXT("progressPct"),M.ProgressPct);R->SetNumberField(TEXT("waypointIndex"),M.WaypointIndex);Results.Add(JV(R));Total+=M.ProgressPct;Active|=M.Status==TEXT("executing");Paused|=M.Status==TEXT("paused");Failed|=M.Status==TEXT("failed");Stopped|=M.Status==TEXT("stopped");}
        J->SetStringField(TEXT("status"),Active?TEXT("executing"):Paused?TEXT("paused"):Failed?TEXT("failed"):Stopped?TEXT("stopped"):TEXT("completed"));J->SetNumberField(TEXT("progressPct"),E.Members.Num()?Total/E.Members.Num():0);J->SetArrayField(TEXT("members"),Results);Es.Add(JV(J));
    }
    O->SetArrayField(TEXT("executions"),Es);
    TArray<TSharedPtr<FJsonValue>> Ps; for(const auto& P:Plans) Ps.Add(JV(P.Value)); O->SetArrayField(TEXT("plans"),Ps); AppendTaskState(O); AppendNativeViewState(O); return O;
}
void ASwarmCCScene::StartHttp()
{
    Router=FHttpServerModule::Get().GetHttpRouter(8765,true); if(!Router) { UE_LOG(LogTemp,Error,TEXT("SwarmCC: cannot bind port 8765")); return; }
    Routes.Add(Router->BindRoute(FHttpPath(TEXT("/api/state")),EHttpServerRequestVerbs::VERB_GET,FHttpRequestHandler::CreateWeakLambda(this,[this](const FHttpServerRequest&,const FHttpResultCallback& Done){Done(JsonResponse(JsonString(State())));return true;})));
    Routes.Add(Router->BindRoute(FHttpPath(TEXT("/api/frame")),EHttpServerRequestVerbs::VERB_GET,FHttpRequestHandler::CreateWeakLambda(this,[this](const FHttpServerRequest& Req,const FHttpResultCallback& Done){Done(Frame(Req));return true;})));
    Routes.Add(Router->BindRoute(FHttpPath(TEXT("/api/command")),EHttpServerRequestVerbs::VERB_POST,FHttpRequestHandler::CreateWeakLambda(this,[this](const FHttpServerRequest& Req,const FHttpResultCallback& Done){Done(Command(Req));return true;})));
    StaticHandle=Router->RegisterRequestPreprocessor(FHttpRequestHandler::CreateWeakLambda(this,[this](const FHttpServerRequest& Req,const FHttpResultCallback& Done){return ServeStatic(Req,Done);}));
    FHttpServerModule::Get().StartAllListeners(); UE_LOG(LogTemp,Display,TEXT("SwarmCC UE READY http://127.0.0.1:8765 session=%s"),*Session);
}
TUniquePtr<FHttpServerResponse> ASwarmCCScene::Frame(const FHttpServerRequest& Request)
{
    const FString* Id=Request.QueryParams.Find(TEXT("camera")); FString Key=Id?*Id:TEXT("primary");
    for(auto& F:Cameras) if(F.Key==Key)
    {
        F.LastRequestedAt=MonoMs();
        if(F.Jpeg.IsEmpty()) return SwarmHttpError(TEXT("NO_FRAME"),TEXT("Camera has not produced a frame"),EHttpServerResponseCodes::ServiceUnavail);
        TArray<uint8> Copy=F.Jpeg; auto R=FHttpServerResponse::Create(MoveTemp(Copy),TEXT("image/jpeg"));
        R->Headers.Add(TEXT("X-Frame-Sequence"),{LexToString(F.Sequence)}); R->Headers.Add(TEXT("X-Captured-At"),{FString::Printf(TEXT("%.0f"),F.CapturedAt)}); R->Headers.Add(TEXT("X-Session-Id"),{Session}); R->Headers.Add(TEXT("X-Vehicle-Id"),{F.VehicleId}); R->Headers.Add(TEXT("X-Camera-Id"),{F.Key}); R->Headers.Add(TEXT("Cache-Control"),{TEXT("no-store")}); return R;
    }
    return SwarmHttpError(TEXT("UNKNOWN_CAMERA"),TEXT("Camera is not an active channel"),EHttpServerResponseCodes::NotFound);
}
bool ASwarmCCScene::ServeStatic(const FHttpServerRequest& Request,const TFunction<void(TUniquePtr<FHttpServerResponse>&&)>& Done)
{
    FString Path=Request.FullPath.GetPath(); if(Path.StartsWith(TEXT("/api/"))) return false;
    if(Request.Verb!=EHttpServerRequestVerbs::VERB_GET) {Done(SwarmHttpError(TEXT("METHOD"),TEXT("GET required"),EHttpServerResponseCodes::BadMethod));return true;}
    if(Path.Contains(TEXT(".."))||Path.Contains(TEXT("\\"))||Path.Contains(TEXT(":"))||Path.Contains(TEXT("%"))) {Done(SwarmHttpError(TEXT("PATH"),TEXT("Invalid resource path")));return true;}
    if(Path==TEXT("/")) Path=TEXT("/index.html"); FString Full=FPaths::ProjectDir()/TEXT("Web")/Path.RightChop(1);
    if(Path==TEXT("/terrain.jpg")) Full=FPaths::ProjectDir()/TEXT("Data/terrain.jpg");
    if(Path==TEXT("/terrain.json")) Full=FPaths::ProjectDir()/TEXT("Data/terrain.json");
    TArray<uint8> Bytes; if(!FFileHelper::LoadFileToArray(Bytes,*Full)){Done(SwarmHttpError(TEXT("NOT_FOUND"),TEXT("Resource not found"),EHttpServerResponseCodes::NotFound));return true;}
    FString Ext=FPaths::GetExtension(Full).ToLower(),Type=TEXT("application/octet-stream");
    if(Ext==TEXT("html"))Type=TEXT("text/html; charset=utf-8");else if(Ext==TEXT("js"))Type=TEXT("text/javascript; charset=utf-8");else if(Ext==TEXT("css"))Type=TEXT("text/css; charset=utf-8");else if(Ext==TEXT("json"))Type=TEXT("application/json; charset=utf-8");else if(Ext==TEXT("jpg")||Ext==TEXT("jpeg"))Type=TEXT("image/jpeg");else if(Ext==TEXT("png"))Type=TEXT("image/png");else if(Ext==TEXT("svg"))Type=TEXT("image/svg+xml");
    auto R=FHttpServerResponse::Create(MoveTemp(Bytes),Type); R->Headers.Add(TEXT("Cache-Control"),{TEXT("no-cache")}); R->Headers.Add(TEXT("X-Content-Type-Options"),{TEXT("nosniff")}); Done(MoveTemp(R));return true;
}

TUniquePtr<FHttpServerResponse> ASwarmCCScene::Command(const FHttpServerRequest& Request)
{
    if(!IsInGameThread()) return SwarmHttpError(TEXT("THREAD"),TEXT("Game thread unavailable"),EHttpServerResponseCodes::ServiceUnavail);
    ExpireManual();
    FString Origin=Header(Request,TEXT("Origin"));
    if((!Origin.IsEmpty()&&Origin!=TEXT("http://127.0.0.1:8765")&&Origin!=TEXT("http://localhost:8765"))||Header(Request,TEXT("Sec-Fetch-Site"))==TEXT("cross-site"))
        return SwarmHttpError(TEXT("ORIGIN"),TEXT("Only the local ground station may send commands"),EHttpServerResponseCodes::Forbidden);
    if(Request.Body.Num()>1024*1024) return SwarmHttpError(TEXT("TOO_LARGE"),TEXT("Request exceeds 1 MB"),EHttpServerResponseCodes::RequestTooLarge);
    if(!Header(Request,TEXT("Content-Type")).StartsWith(TEXT("application/json"))) return SwarmHttpError(TEXT("CONTENT_TYPE"),TEXT("application/json required"),EHttpServerResponseCodes::UnsupportedMedia);
    FUTF8ToTCHAR Convert(reinterpret_cast<const ANSICHAR*>(Request.Body.GetData()),Request.Body.Num()); FString Body(Convert.Length(),Convert.Get());
    TSharedPtr<FJsonObject> J; if(!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Body),J)||!J.IsValid()) return SwarmHttpError(TEXT("JSON"),TEXT("Invalid JSON object"));
    FString ReqId,ClientSession,Kind; StringField(J,TEXT("requestId"),ReqId); StringField(J,TEXT("sessionId"),ClientSession); StringField(J,TEXT("kind"),Kind);
    auto FailedReceipt=[&](const FString& FailureCode,const FString& Reason,EHttpServerResponseCodes Status=EHttpServerResponseCodes::BadRequest)
    {auto R=Obj();R->SetStringField(TEXT("requestId"),ReqId);R->SetStringField(TEXT("sessionId"),Session);R->SetStringField(TEXT("status"),TEXT("failed"));R->SetStringField(TEXT("errorCode"),FailureCode);R->SetStringField(TEXT("reason"),Reason);R->SetNumberField(TEXT("appliedAt"),NowMs());return JsonResponse(JsonString(R),Status);};
    if(ReqId.IsEmpty()||ReqId.Len()>128) return FailedReceipt(TEXT("REQUEST_ID"),TEXT("requestId must contain 1-128 characters"));
    if(!J->HasTypedField<EJson::String>(TEXT("sessionId")))return FailedReceipt(TEXT("SESSION_TYPE"),TEXT("sessionId must be a string"));
    if(ClientSession!=Session) return FailedReceipt(TEXT("SESSION"),TEXT("Session changed; reload state before retrying"),EHttpServerResponseCodes::Conflict);
    if(!J->HasTypedField<EJson::String>(TEXT("kind")))return FailedReceipt(TEXT("KIND_TYPE"),TEXT("kind must be a string"));
    // The full canonical serialization is retained to detect accidental request-ID reuse.
    FString Fingerprint=JsonString(CanonicalValue(JV(J))->AsObject());
    if(auto Old=Receipts.Find(ReqId)) { if(Old->Fingerprint!=Fingerprint) return FailedReceipt(TEXT("REQUEST_REUSED"),TEXT("requestId was used with different parameters"),EHttpServerResponseCodes::Conflict); return JsonResponse(Old->Body); }
    if(ExpiredReceiptIds.Contains(ReqId))return FailedReceipt(TEXT("RESULT_EXPIRED"),TEXT("This request has already been processed; its detailed receipt expired. Use a new ID only for a new action."),EHttpServerResponseCodes::Conflict);
    FString Problem,Code=TEXT("INVALID_PARAMETERS"),Id,ResultControlId,ResultExecutionId;bool Accepted=false;TSharedPtr<FJsonObject> Extra;
    bool VehicleIdIsString=StringField(J,TEXT("vehicleId"),Id); int32 VI=FindVehicle(Id);
    auto NeedVehicle=[&](){if(VI==INDEX_NONE){Problem=TEXT("Unknown vehicleId");return false;}return true;};
    auto ReadMembers=[&](TArray<int32>& Members)
    {
        const TArray<TSharedPtr<FJsonValue>>* Items=nullptr;
        if(!J->TryGetArrayField(TEXT("vehicleIds"),Items)||Items->IsEmpty()||Items->Num()>Vehicles.Num()){Problem=TEXT("A nonempty vehicleIds array is required");return false;}
        for(const auto& Item:*Items){FString S;if(Item->Type!=EJson::String||!Item->TryGetString(S)){Problem=TEXT("vehicleIds members must be strings");return false;}int32 I=FindVehicle(S);if(I==INDEX_NONE||Members.Contains(I)){Problem=TEXT("Unknown or duplicate vehicleId");return false;}Members.Add(I);}return true;
    };
    if(Kind==TEXT("groupCommand")||Kind==TEXT("mission"))
    {HandleTaskCommand(Kind,J,Problem,Code,Accepted,Extra);}
    else if(Kind==TEXT("nativeLayout"))
    {ApplyNativeLayout(J,Problem);}
    else if(Kind==TEXT("inputPreferences"))
    {
        const TSharedPtr<FJsonObject>* Settings=nullptr;
        FSwarmInputPreferences Next;
        if(!J->TryGetObjectField(TEXT("preferences"),Settings)||!DecodePreferences(*Settings,Next))
            Problem=TEXT("请检查操作设置的类型、范围和步长");
        else if(!StorePreferences(Next))
        {Problem=TEXT("无法保存操作设置，请检查 Saved 目录写入权限");Code=TEXT("PREFERENCES_IO");}
        else {Extra=Obj();Extra->SetObjectField(TEXT("preferences"),EncodePreferences(InputPrefs));}
    }
    else if(Kind==TEXT("manual"))
    {
        FString Action;StringField(J,TEXT("action"),Action);
        if(NeedVehicle())
        {
            if(Action==TEXT("acquire"))
            {
                if(!Running){Problem=TEXT("Simulation is paused");Code=TEXT("SIMULATION_PAUSED");}
                else if(!Vehicles[VI].Connected){Problem=TEXT("Vehicle link is unavailable");Code=TEXT("LINK_UNAVAILABLE");}
                else if(!ManualControl.Id.IsEmpty()){Problem=TEXT("Another manual control lease is active");Code=TEXT("CONTROL_BUSY");}
                else ResultControlId=AcquireManual(VI,TEXT("web"));
            }
            else if(Action==TEXT("input")||Action==TEXT("release"))
            {
                FString ControlId;StringField(J,TEXT("controlId"),ControlId);
                if(ControlId.IsEmpty()||ManualControl.Id!=ControlId||ManualControl.VehicleIndex!=VI||ManualControl.Owner!=TEXT("web")){Problem=TEXT("Control lease expired or was released; acquire a new lease");Code=TEXT("CONTROL_EXPIRED");}
                else if(Action==TEXT("release")){ReleaseManual();}
                else
                {
                    double Seq,E,N,U;
                    if(!Number(J,TEXT("inputSeq"),Seq,1,9007199254740991.)||FMath::FloorToDouble(Seq)!=Seq||Seq<=ManualControl.InputSeq){Problem=TEXT("inputSeq must strictly increase within the active lease");Code=TEXT("INPUT_SEQUENCE");}
                    else if(!Number(J,TEXT("eastMps"),E,-20,20)||!Number(J,TEXT("northMps"),N,-20,20)||!Number(J,TEXT("upMps"),U,-10,10)||FVector(E,N,0).Size()>20.0001)Problem=TEXT("Manual velocity exceeds supported bounds");
                    else if(!Running||!Vehicles[VI].Connected){ReleaseManual();Problem=TEXT("Control is unavailable");Code=TEXT("CONTROL_UNAVAILABLE");}
                    else{Vehicles[VI].Velocity=FVector(E,N,U);ManualControl.InputSeq=int64(Seq);ManualControl.ExpiresAt=MonoMs()+500;ResultControlId=ManualControl.Id;}
                }
            }
            else Problem=TEXT("Unknown manual action");
        }
    }
    else if(Kind==TEXT("vehicleAction"))
    {
        FString Action;StringField(J,TEXT("action"),Action);TArray<int32> Members;
        if(ReadMembers(Members))
        {
            if(Action!=TEXT("hover")&&Action!=TEXT("returnHome"))Problem=TEXT("Unknown vehicle action");
            else if(Action==TEXT("returnHome")&&!Running){Problem=TEXT("Simulation is paused");Code=TEXT("SIMULATION_PAUSED");}
            else for(int32 I:Members)if(!Vehicles[I].Connected){Problem=TEXT("One or more selected vehicles are offline; no action applied");Code=TEXT("LINK_UNAVAILABLE");break;}
            if(Problem.IsEmpty())
            {
                InterruptMissionsFor(Members,TEXT("独立飞机指令覆盖，任务链已停止"));
                if(Action==TEXT("hover")){for(int32 I:Members){if(ManualControl.VehicleIndex==I)ReleaseManual();SetTaskStatus(I,TEXT("stopped"));}}
                else{ResultExecutionId=StartExecution(TEXT("returnHome"),TEXT(""),0,Members,{},8);Accepted=true;}
            }
        }
    }
    else if(Kind==TEXT("executePlan"))
    {
        FString Action;StringField(J,TEXT("action"),Action);
        if(Action==TEXT("start"))
        {
            FString PlanId;StringField(J,TEXT("planId"),PlanId);double Revision=0,Speed=0;auto* Stored=Plans.Find(PlanId+TEXT(":apply"));
            if(!Running){Problem=TEXT("Simulation is paused");Code=TEXT("SIMULATION_PAUSED");}
            else if(!Stored){Problem=TEXT("Apply a plan before execution");Code=TEXT("PLAN_NOT_APPLIED");}
            else if(!Number(J,TEXT("appliedAt"),Revision,0,9e15)||FMath::Abs(Revision-(*Stored)->GetNumberField(TEXT("updatedAt")))>.01){Problem=TEXT("Applied plan revision changed; review the current plan");Code=TEXT("PLAN_REVISION");}
            else if(!Number(J,TEXT("speedMps"),Speed,1,20))Problem=TEXT("speedMps must be 1-20 m/s");
            else
            {
                const auto& Points=(*Stored)->GetArrayField(TEXT("points"));TArray<int32> Members;TArray<FVector> Route;
                if(Points.Num()<2){Problem=TEXT("Polygon-only plans do not define a flight route");Code=TEXT("NO_ROUTE");}
                for(const auto& Item:(*Stored)->GetArrayField(TEXT("vehicleIds")))
                {int32 I=FindVehicle(Item->AsString());if(I==INDEX_NONE||!Vehicles[I].Connected){Problem=TEXT("A plan member is unavailable; no execution started");Code=TEXT("LINK_UNAVAILABLE");break;}if(!Members.Contains(I))Members.Add(I);}
                if(!ManualControl.Id.IsEmpty()&&Members.Contains(ManualControl.VehicleIndex)){Problem=TEXT("Release manual control before starting a route");Code=TEXT("CONTROL_BUSY");}
                if(Problem.IsEmpty())
                {InterruptMissionsFor(Members,TEXT("独立航线执行覆盖，任务链已停止"));for(const auto& Item:Points){auto P=Item->AsObject();Route.Add(MapPoint(P->GetNumberField(TEXT("mapX")),P->GetNumberField(TEXT("mapY")),P->GetNumberField(TEXT("aglM")))/100.);}ResultExecutionId=StartExecution(TEXT("route"),PlanId,Revision,Members,Route,Speed);Accepted=true;}
            }
        }
        else if(Action==TEXT("pause")||Action==TEXT("resume")||Action==TEXT("stop"))
        {
            FString ExecutionId;StringField(J,TEXT("executionId"),ExecutionId);auto* E=Executions.Find(ExecutionId);
            bool MissionOwned=false;for(const auto& Pair:Missions)if(Pair.Value.Status==TEXT("running")||Pair.Value.Status==TEXT("paused"))for(const auto& Node:Pair.Value.Nodes)if(Node.ExecutionId==ExecutionId)MissionOwned=true;
            if(MissionOwned){Problem=TEXT("This execution belongs to a mission; use mission pause/resume/stop");Code=TEXT("MISSION_OWNED");}
            else if(!E){Problem=TEXT("Unknown executionId");Code=TEXT("UNKNOWN_EXECUTION");}
            else
            {
                TArray<int32> Affected;
                for(int32 I:E->Members)if(Vehicles[I].ExecutionId==ExecutionId&&(Vehicles[I].TaskStatus==TEXT("executing")||Vehicles[I].TaskStatus==TEXT("paused")))Affected.Add(I);
                if(Affected.IsEmpty()){Problem=TEXT("Execution has already ended");Code=TEXT("EXECUTION_ENDED");}
                else if(Action==TEXT("resume"))
                {
                    if(!Running){Problem=TEXT("Simulation is paused");Code=TEXT("SIMULATION_PAUSED");}
                    for(int32 I:Affected)if(!Vehicles[I].Connected){Problem=TEXT("A member is offline");Code=TEXT("LINK_UNAVAILABLE");break;}
                    if(!ManualControl.Id.IsEmpty()&&Affected.Contains(ManualControl.VehicleIndex)){Problem=TEXT("Release manual control before resuming");Code=TEXT("CONTROL_BUSY");}
                }
                if(Problem.IsEmpty())for(int32 I:Affected)
                {
                    if(Action!=TEXT("resume")){if(ManualControl.VehicleIndex==I)ReleaseManual();SetTaskStatus(I,Action==TEXT("pause")?TEXT("paused"):TEXT("stopped"));}
                    else{Vehicles[I].TaskStatus=TEXT("executing");Vehicles[I].FlightState=E->Kind;UpdateExecutionMember(I);Accepted=true;}
                }
                if(Problem.IsEmpty())ResultExecutionId=ExecutionId;
            }
        }
        else Problem=TEXT("Unknown executePlan action");
    }
    else if(Kind==TEXT("selection"))
    {
        TArray<int32> Scope;
        if(NeedVehicle())
        {
            if(J->HasField(TEXT("vehicleIds")))
            {
                const TArray<TSharedPtr<FJsonValue>>* Ids=nullptr;
                if(!J->TryGetArrayField(TEXT("vehicleIds"),Ids)||Ids->IsEmpty()||Ids->Num()>Vehicles.Num())Problem=TEXT("vehicleIds must be a nonempty array of valid members");
                else for(const auto& Value:*Ids){FString S;if(Value->Type!=EJson::String||!Value->TryGetString(S)||FindVehicle(S)==INDEX_NONE||Scope.Contains(FindVehicle(S))){Problem=TEXT("Unknown or duplicate observation member");break;}Scope.Add(FindVehicle(S));}
            }
            else Scope.Add(VI);
            if(Problem.IsEmpty()&&!Scope.Contains(VI))Problem=TEXT("Focus vehicleId must be included in vehicleIds");
            if(Problem.IsEmpty()){if(VI!=Selected&&!ManualControl.Id.IsEmpty())ReleaseManual();Selected=VI;SelectedIndices=Scope;InvalidatePrimary();}
        }
    }
    else if(Kind==TEXT("view"))
    {
        FString M;StringField(J,TEXT("mode"),M);
        if(J->HasField(TEXT("vehicleId"))&&!VehicleIdIsString)Problem=TEXT("vehicleId must be a string");
        else if(M!=TEXT("overview")&&M!=TEXT("follow")&&M!=TEXT("gimbal")&&M!=TEXT("free")) Problem=TEXT("Unknown view mode");
        else if(J->HasField(TEXT("vehicleId"))&&VI==INDEX_NONE) Problem=TEXT("Unknown vehicleId");
        else if(VI!=INDEX_NONE&&!SelectedIndices.Contains(VI))Problem=TEXT("Focus is outside observation scope; change selection first");
        else {if(VI!=INDEX_NONE){if(VI!=Selected&&!ManualControl.Id.IsEmpty())ReleaseManual();Selected=VI;}Mode=M;NativeLayout=TEXT("single");NativeFocusVehicleId.Reset();InvalidatePrimary();}
    }
    else if(Kind==TEXT("gimbal"))
    {
        double Y,P,F;
        if(NeedVehicle())
        {
            if(!Vehicles[VI].Connected){Problem=TEXT("Vehicle link is unavailable; no queued command");Code=TEXT("LINK_UNAVAILABLE");}
            else if(J->HasField(TEXT("keyboard"))&&(VI!=Selected||Mode!=TEXT("gimbal")||NativeLayout!=TEXT("single")||Vehicles[VI].VideoFrozen||bInputHelpOpen))
            {Problem=TEXT("镜头上下文已经改变，按键输入已取消");Code=TEXT("GIMBAL_CONTEXT");}
            else if(!Number(J,TEXT("yawDeg"),Y,-180,180)||!Number(J,TEXT("pitchDeg"),P,-90,20)||!Number(J,TEXT("fovDeg"),F,20,100)) Problem=TEXT("Gimbal values are outside supported ranges");
            else {InterruptMissionsFor({VI},TEXT("独立云台操作覆盖，任务链已停止"));auto& V=Vehicles[VI];V.GimbalYaw=Y;V.GimbalPitch=P;V.Fov=F;for(int32 I=0;I<Cameras.Num();I++)if((I==0&&Selected==VI)||Cameras[I].VehicleId==Id)UpdateCamera(I);}
        }
    }
    else if(Kind==TEXT("channels"))
    {
        const TArray<TSharedPtr<FJsonValue>>* Items=nullptr;TArray<FString> Ids;
        if(!J->TryGetArrayField(TEXT("vehicleIds"),Items)||Items->Num()!=4)Problem=TEXT("Four different vehicle IDs required");
        else {for(const auto& V:*Items){FString S;if(V->Type!=EJson::String||!V->TryGetString(S)||FindVehicle(S)==INDEX_NONE||Ids.Contains(S)){Problem=TEXT("Invalid or repeated channel ID");break;}Ids.Add(S);}}
        if(Problem.IsEmpty())
        {
            // Cache by stable source ID before changing slots. Reordering is not a new frame.
            for(int32 I=1;I<Cameras.Num();I++)if(!Cameras[I].Jpeg.IsEmpty())
            {auto* Old=LastVehicleFrames.Find(Cameras[I].VehicleId);if(!Old||Old->Sequence<Cameras[I].Sequence)LastVehicleFrames.Add(Cameras[I].VehicleId,Cameras[I]);}
            for(int32 I=0;I<4;I++)
            {auto& C=Cameras[I+1];if(const auto* Cached=LastVehicleFrames.Find(Ids[I]))C=*Cached;else C=FSwarmCamera();C.Key=Ids[I];C.VehicleId=Ids[I];const auto& V=Vehicles[FindVehicle(Ids[I])];C.Frozen=C.Frozen||!V.Connected||V.VideoFrozen;}
        }
    }
    else if(Kind==TEXT("freeze"))
    {bool B;if(NeedVehicle()){if(!BoolField(J,TEXT("frozen"),B))Problem=TEXT("frozen must be a boolean");else {Vehicles[VI].VideoFrozen=B;if(B)MarkSourceFrozen(Id);}}}
    else if(Kind==TEXT("link"))
    {bool B;if(NeedVehicle()){if(!BoolField(J,TEXT("connected"),B))Problem=TEXT("connected must be a boolean");else SetLink(VI,B);}}
    else if(Kind==TEXT("simulation"))
    {bool B;if(!BoolField(J,TEXT("running"),B))Problem=TEXT("running must be a boolean");else {Running=B;if(!B)ReleaseManual();}}
    else if(Kind==TEXT("freeCamera"))
    {
        double E,N,U,Y,P;
        if(!Number(J,TEXT("eastM"),E,-WidthM/2,WidthM/2)||!Number(J,TEXT("northM"),N,-HeightM/2,HeightM/2)||!Number(J,TEXT("upM"),U,0,10000)||!Number(J,TEXT("yawDeg"),Y,-180,180)||!Number(J,TEXT("pitchDeg"),P,-90,20))Problem=TEXT("Free camera values are outside scene bounds");
        else if(U<Ground(E,N)+1)Problem=TEXT("Free camera must remain above terrain");
        else {FreePosition=FVector(E,N,U);FreeRotation=FRotator(P,Y,0);Mode=TEXT("free");NativeLayout=TEXT("single");NativeFocusVehicleId.Reset();InvalidatePrimary();}
    }
    else if(Kind==TEXT("ack"))
    {
        const TArray<TSharedPtr<FJsonValue>>* Items=nullptr;TArray<FString> Ids;
        if(!J->TryGetArrayField(TEXT("alertIds"),Items)||Items->Num()>256)Problem=TEXT("alertIds must be an array with at most 256 entries");
        else for(const auto& V:*Items){FString S;if(V->Type!=EJson::String||!V->TryGetString(S)||!Alerts.ContainsByPredicate([&](const FSwarmAlert& A){return A.Id==S;})){Problem=TEXT("Unknown alert ID");break;}Ids.Add(S);}
        if(Problem.IsEmpty())for(auto& A:Alerts)if(Ids.Contains(A.Id))A.Acknowledged=true;
    }
    else if(Kind==TEXT("plan"))
    {
        FString Phase,PlanId;StringField(J,TEXT("phase"),Phase);StringField(J,TEXT("planId"),PlanId);
        if(PlanId.IsEmpty()||PlanId.Len()>80)Problem=TEXT("planId required (1-80 characters)");
        else if(Phase==TEXT("cancel")){Plans.Remove(PlanId+TEXT(":draft"));PlansDirty=true;}
        else if(Phase!=TEXT("draft")&&Phase!=TEXT("apply"))Problem=TEXT("Unknown plan phase");
        else
        {
            const TArray<TSharedPtr<FJsonValue>>* Members=nullptr,*Points=nullptr,*Polygon=nullptr;
            if(!J->TryGetArrayField(TEXT("vehicleIds"),Members)||Members->IsEmpty()||Members->Num()>200||!J->TryGetArrayField(TEXT("points"),Points)||Points->Num()>500||!J->TryGetArrayField(TEXT("polygon"),Polygon)||Polygon->Num()>128)Problem=TEXT("Invalid plan arrays");
            else
            {
                for(const auto& V:*Members){FString S;if(V->Type!=EJson::String||!V->TryGetString(S)||FindVehicle(S)==INDEX_NONE){Problem=TEXT("Unknown plan member");break;}}
                if(Points->Num()<2&&Polygon->Num()<3)Problem=TEXT("Provide a route with two points or a polygon with three points");
                if(Points->Num()==1)Problem=TEXT("Route needs at least two points; omit the route for a polygon-only plan");
                if(Polygon->Num()>0&&Polygon->Num()<3)Problem=TEXT("Polygon needs at least three points");
                for(const auto& V:*Points){const TSharedPtr<FJsonObject>* P=nullptr;double X,Y,A;if(!V->TryGetObject(P)||!Number(*P,TEXT("mapX"),X,0,1600)||!Number(*P,TEXT("mapY"),Y,0,1067)||!Number(*P,TEXT("aglM"),A,5,500)){Problem=TEXT("Route point outside supported range (AGL 5-500 m)");break;}}
                for(const auto& V:*Polygon){const TSharedPtr<FJsonObject>* P=nullptr;double X,Y;if(!V->TryGetObject(P)||!Number(*P,TEXT("mapX"),X,0,1600)||!Number(*P,TEXT("mapY"),Y,0,1067)){Problem=TEXT("Polygon point outside supported range");break;}}
                if(Problem.IsEmpty())
                {
                    auto P=Obj();P->SetStringField(TEXT("planId"),PlanId);P->SetStringField(TEXT("phase"),Phase);P->SetNumberField(TEXT("updatedAt"),NowMs());P->SetArrayField(TEXT("vehicleIds"),*Members);P->SetArrayField(TEXT("points"),*Points);P->SetArrayField(TEXT("polygon"),*Polygon);
                    if(Phase==TEXT("apply"))Plans.Remove(PlanId+TEXT(":draft"));Plans.Add(PlanId+TEXT(":")+Phase,P);PlansDirty=true;
                }
            }
        }
    }
    else {Problem=TEXT("Unknown command kind");Code=TEXT("UNKNOWN_COMMAND");}
    auto R=Obj();R->SetStringField(TEXT("requestId"),ReqId);R->SetStringField(TEXT("sessionId"),Session);R->SetStringField(TEXT("status"),Problem.IsEmpty()?(Accepted?TEXT("accepted"):TEXT("completed")):TEXT("failed"));R->SetStringField(TEXT("errorCode"),Problem.IsEmpty()?TEXT(""):Code);R->SetStringField(TEXT("reason"),Problem);R->SetNumberField(TEXT("appliedAt"),NowMs());
    if(Problem.IsEmpty()&&!ResultControlId.IsEmpty())R->SetStringField(TEXT("controlId"),ResultControlId);
    if(Problem.IsEmpty()&&!ResultExecutionId.IsEmpty())R->SetStringField(TEXT("executionId"),ResultExecutionId);
    if(Problem.IsEmpty()&&Kind==TEXT("gimbal")){auto G=Obj();G->SetNumberField(TEXT("yawDeg"),Vehicles[VI].GimbalYaw);G->SetNumberField(TEXT("pitchDeg"),Vehicles[VI].GimbalPitch);G->SetNumberField(TEXT("fovDeg"),Vehicles[VI].Fov);R->SetObjectField(TEXT("readback"),G);}
    if(Problem.IsEmpty()&&Extra)for(const auto& Field:Extra->Values)R->SetField(Field.Key.ToView(),Field.Value);
    FString Result=JsonString(R);Receipts.Add(ReqId,{Fingerprint,Result});ReceiptOrder.Add(ReqId);if(ReceiptOrder.Num()>512){ExpiredReceiptIds.Add(ReceiptOrder[0]);Receipts.Remove(ReceiptOrder[0]);ReceiptOrder.RemoveAt(0);}
    return JsonResponse(Result);
}
void ASwarmCCScene::DrawPlans()
{
    if(!PlansDirty)return;PlansDirty=false;
    for(auto Mesh:PlanMeshes)if(IsValid(Mesh))Mesh->DestroyComponent();PlanMeshes.Reset();
    // Persistent surface geometry is included by SceneCapture, unlike transient debug-line batches.
    UMaterialInterface* OverlayMaterial=LoadObject<UMaterialInterface>(nullptr,TEXT("/Engine/EngineDebugMaterials/VertexColorMaterial.VertexColorMaterial"));
    for(const auto& Entry:Plans)
    {
        const auto& P=Entry.Value;bool Draft=P->GetStringField(TEXT("phase"))==TEXT("draft");FLinearColor Color=Draft?FLinearColor(1.f,.72f,.08f):FLinearColor(.05f,1.f,.64f);
        const auto& Points=P->GetArrayField(TEXT("points"));const auto& Polygon=P->GetArrayField(TEXT("polygon"));
        TArray<FVector> Vertices,Normals;TArray<FVector2D> UV;TArray<int32> Triangles;TArray<FLinearColor> Colors;TArray<FProcMeshTangent> Tangents;
        auto Pt=[&](const TSharedPtr<FJsonValue>& V,bool Route){auto J=V->AsObject();return MapPoint(J->GetNumberField(TEXT("mapX")),J->GetNumberField(TEXT("mapY")),Route?J->GetNumberField(TEXT("aglM")):8.);};
        auto Ribbon=[&](FVector A,FVector B,bool Drape)
        {
            FVector Direction=B-A;Direction.Z=0;double Distance=Direction.Size();if(Distance<1)return;
            FVector Side=FVector::CrossProduct(FVector::UpVector,Direction.GetSafeNormal())*600.;
            int32 Steps=FMath::Clamp(FMath::CeilToInt(Distance/2500.),1,2048);
            for(int32 K=0;K<Steps;K++)
            {
                if(Draft&&(K%2))continue;
                FVector Start=FMath::Lerp(A,B,double(K)/Steps),End=FMath::Lerp(A,B,double(K+1)/Steps);
                FVector Quad[4]={Start-Side,Start+Side,End+Side,End-Side};int32 Base=Vertices.Num();
                for(auto V:Quad){if(Drape)V.Z=(Ground(V.X/100.,V.Y/100.)+8)*100;Vertices.Add(V);Normals.Add(FVector::UpVector);UV.Add(FVector2D::ZeroVector);Colors.Add(Color);}
                // Both sides are intentional: these are visibility overlays, not physical surfaces.
                Triangles.Append({Base,Base+1,Base+2,Base,Base+2,Base+3,Base+2,Base+1,Base,Base+3,Base+2,Base});
            }
        };
        for(int32 I=1;I<Points.Num();I++)Ribbon(Pt(Points[I-1],true),Pt(Points[I],true),false);
        for(int32 I=0;I<Polygon.Num();I++)Ribbon(Pt(Polygon[I],false),Pt(Polygon[(I+1)%Polygon.Num()],false),true);
        if(Vertices.IsEmpty())continue;
        auto Mesh=NewObject<UProceduralMeshComponent>(this);Mesh->SetupAttachment(RootComponent);Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);Mesh->SetCastShadow(false);Mesh->RegisterComponent();
        Mesh->CreateMeshSection_LinearColor(0,Vertices,Triangles,Normals,UV,Colors,Tangents,false);
        if(OverlayMaterial)Mesh->SetMaterial(0,OverlayMaterial);
        else if(auto Base=LoadObject<UMaterialInterface>(nullptr,TEXT("/Game/SwarmCC/M_Node.M_Node"))){auto Mat=UMaterialInstanceDynamic::Create(Base,this);Mat->SetVectorParameterValue(TEXT("Tint"),Color);Mesh->SetMaterial(0,Mat);}
        PlanMeshes.Add(Mesh);
    }
}
ASwarmCCGameMode::ASwarmCCGameMode() {DefaultPawnClass=nullptr;HUDClass=ASwarmCCViewportHUD::StaticClass();}
void ASwarmCCGameMode::BeginPlay() {Super::BeginPlay();GetWorld()->SpawnActor<ASwarmCCScene>();}
