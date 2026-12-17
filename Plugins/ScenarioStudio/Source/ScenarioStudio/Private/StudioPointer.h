#pragma once
#include "CoreMinimal.h"

class UGameViewportClient;

// Accumulate device events between frames. Distances are in client pixels,
// zoom is logarithmic so subdividing a gesture does not change its effect.
struct FStudioMotion
{
    FVector2D Pan=FVector2D::ZeroVector, Orbit=FVector2D::ZeroVector;
    double Zoom=0;
    void Wheel(int32 Delta, bool Horizontal, bool Pinch, bool FromPad, int32 Mode)
    {
        if(Pinch){ Zoom+=FMath::Clamp(Delta*.00125,-.45,.45);return; }
        const bool Pad=Horizontal||Mode==1||(Mode==0&&(FromPad||Delta%120!=0));
        if(Pad){ if(Horizontal)Pan.X-=Delta*.80; else Pan.Y+=Delta*.80; }
        else Zoom+=Delta*.0011;
    }
};

class IStudioPointer
{
public:
    virtual ~IStudioPointer()=default;
    virtual FStudioMotion Consume(int32 Mode)=0;
    virtual bool UsesPrecisionPad()const=0;
};
TSharedPtr<IStudioPointer> AttachStudioPointer(UGameViewportClient* Client);
