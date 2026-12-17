#pragma once

#include "CoreMinimal.h"

inline FVector StudioWorld(FVector ENU) { return {100.*ENU.X,-100.*ENU.Y,100.*ENU.Z}; }

struct FStudioObject
{
    FString Id, Kind;
    double X=0,Y=0,Z=0,W=1,D=1,H=1,Yaw=0;
    int32 Variant=0;
};

struct FStudioParams
{
    int32 Task=0, Seed=17, Level=2, Light=0;
    double BridgeHeight=18, BridgeWidth=20, WaterWidth=100, RoadWidth=12;
    double Brightness=100, Sun=142, Fog=8, WaterGlint=42, GlassGlint=30, Wind=3, Direction=90;
    bool bNight=false, bLabels=true;
    double WaterLevel=0, Current=.35, RainRate=8, Wetness=0, Visibility=6545, Gust=0, SunElevation=42;
    double Rain() const { return Weather==TEXT("rain")?RainRate:0.; }
    double WetSurface() const { return FMath::Max(Wetness*.01,1.-FMath::Exp(-Rain()/6.)); }
    double Gap() const { return BridgeHeight-FMath::Min(2.52,(BridgeHeight-3.)*.25)-WaterLevel; }
    double Transmission(double Distance) const { return FMath::Exp(-2.99573227355*Distance/Visibility); }
    double WindAt(double T) const { return Wind+Gust*(.5-.5*FMath::Cos(UE_DOUBLE_PI*T/4.)); }
    double WindTravel(double T) const { return (Wind+Gust*.5)*T-2.*Gust*FMath::Sin(UE_DOUBLE_PI*T/4.)/UE_DOUBLE_PI; }
    FString Weather=TEXT("clear"), SceneId, Name;
    TArray<FStudioObject> Objects;
};

// The entire public builder API uses metres and geographic clockwise headings.
// Only the batched output is converted into Unreal world units.
struct FStudioGeometry
{
    TMap<FString,TArray<FTransform>> Batches;
    void Box(FVector C,FVector Size,const char* M,double Heading=0);
    void Cylinder(FVector C,double Radius,double Height,const char* M);
    void Sphere(FVector C,FVector Size,const char* M);
    void Cone(FVector C,double Radius,double Height,const char* M);
    void Rod(FVector A,FVector B,double Radius,const char* M);
    void Beam(FVector A,FVector B,double Width,double Height,const char* M);
private:
    void Add(const TCHAR* Mesh,const char* M,FVector C,FVector Size,const FQuat& Rot);
};
void BuildStudioBridge(FStudioGeometry& G,const FStudioParams& P);
void BuildStudioBanks(FStudioGeometry& G,const FStudioParams& P);
void BuildStudioAircraft(FStudioGeometry& G,const FStudioObject& O);
