#include "StudioGeometry.h"

void FStudioGeometry::Add(const TCHAR* Mesh,const char* M,FVector C,FVector Size,const FQuat& Rot)
{
    if(Size.GetMin()<=0.0001)return;
    // Data is right-handed ENU. Reflect north once on entry to the UE left-handed frame.
    // These symmetric primitives support a reflection of both world and local Y (M R M).
    const FQuat RotUE(-Rot.X,Rot.Y,-Rot.Z,Rot.W);
    Batches.FindOrAdd(FString(Mesh)+TEXT("/")+ANSI_TO_TCHAR(M)).Emplace(RotUE,StudioWorld(C),Size);
}
void FStudioGeometry::Box(FVector C,FVector S,const char* M,double Heading)
{
    Add(TEXT("Cube"),M,C,S,FRotator(0,-Heading,0).Quaternion());
}
void FStudioGeometry::Cylinder(FVector C,double R,double H,const char* M)
{
    Add(TEXT("Cylinder"),M,C,FVector(2*R,2*R,H),FQuat::Identity);
}
void FStudioGeometry::Sphere(FVector C,FVector S,const char* M)
{
    Add(TEXT("Sphere"),M,C,S,FQuat::Identity);
}
void FStudioGeometry::Cone(FVector C,double R,double H,const char* M)
{
    Add(TEXT("Cone"),M,C,FVector(2*R,2*R,H),FQuat::Identity);
}
void FStudioGeometry::Rod(FVector A,FVector B,double R,const char* M)
{
    Add(TEXT("Cylinder"),M,(A+B)*0.5,FVector(2*R,2*R,(B-A).Size()),FRotationMatrix::MakeFromZ(B-A).ToQuat());
}
void FStudioGeometry::Beam(FVector A,FVector B,double Width,double Height,const char* M)
{
    Add(TEXT("Cube"),M,(A+B)*.5,FVector((B-A).Size(),Width,Height),FRotationMatrix::MakeFromXZ(B-A,FVector::UpVector).ToQuat());
}
