#pragma once

#include "CoreMinimal.h"

// Preview data stays in ENU metres. No synthetic live telemetry or flight commands.
struct FStudioTrack
{
    FString Id, Name;
    TArray<FVector> Points;
    TArray<FVector> Area, Baseline;
    bool bDraft=false;
    FVector Target=FVector::ZeroVector;

    FVector Sample(double Time,double Duration) const
    {
        if(Points.IsEmpty())return Target;
        if(Points.Num()<2||Duration<=0.)return Points[0];
        const double T=FMath::Clamp(Time/Duration,0.,1.)*(Points.Num()-1);
        const int32 Segment=FMath::Min(Points.Num()-2,FMath::FloorToInt(T));
        // Repeated waypoints intentionally encode a dwell, especially in arrival trials.
        return FMath::Lerp(Points[Segment],Points[Segment+1],T-Segment);
    }
};

struct FStudioMission
{
    TArray<FStudioTrack> Tracks;
    FString Focus, Camera;
    double Time=0,Duration=0;
    bool bRunning=false;

    const FStudioTrack* Find(const FString& Id) const
    {
        return Tracks.FindByPredicate([&](const FStudioTrack& Track){return Track.Id==Id;});
    }
    bool IsAttached() const
    {
        return !Tracks.IsEmpty()&&(Camera==TEXT("follow")||Camera==TEXT("onboard"));
    }
};
