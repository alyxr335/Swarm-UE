#include "ScenarioStudioGameMode.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Engine/Texture2D.h"
#include "Engine/StaticMesh.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyLightComponent.h"

namespace {
struct FSurfaceStyle
{
    const TCHAR* Hex;
    float Roughness=.73f, Metallic=.01f;
    const TCHAR* Texture=nullptr;
    float Blend=0.f, Period=350.f;
};
const TMap<FString,FSurfaceStyle> Library={
    {TEXT("concrete"),{TEXT("A6A7A4"),.86f,.0f,TEXT("Concrete"),.94f,540.f}},
    {TEXT("steel"),{TEXT("CBD1D0"),.38f,.19f,TEXT("Concrete"),.24f,320.f}},
    {TEXT("asphalt"),{TEXT("53585A"),.85f,.0f,TEXT("Asphalt"),.71f,460.f}},
    {TEXT("marking"),{TEXT("F2F1DB"),.68f,.02f,TEXT("Asphalt"),.15f,225.f}},
    {TEXT("glass"),{TEXT("396376"),.21f,.38f}},
    {TEXT("window"),{TEXT("567889"),.29f,.48f}},
    {TEXT("orange"),{TEXT("EB7A25"),.46f,.02f}},
    {TEXT("red"),{TEXT("BD3C31"),.47f,.05f}},
    {TEXT("navy"),{TEXT("154B66"),.45f,.09f}},
    {TEXT("metal"),{TEXT("818A8D"),.46f,.52f}},
    {TEXT("dark"),{TEXT("39434B"),.55f,.18f}},
    {TEXT("light"),{TEXT("FFF3DC"),.24f,.02f}},
    {TEXT("railLight"),{TEXT("9CA5A6"),.42f,.12f}},
    {TEXT("rubber"),{TEXT("191F20"),.81f,.01f}},
    {TEXT("grass"),{TEXT("89A05D"),.95f,0.f,TEXT("Grass"),.67f,1290.f}},
    {TEXT("grass2"),{TEXT("9DAE71"),.92f,0.f,TEXT("Grass"),.68f,1560.f}},
    {TEXT("paving"),{TEXT("B9B1A0"),.86f,0.f,TEXT("Concrete"),.66f,520.f}},
    {TEXT("rock"),{TEXT("898276"),.9f,0.f,TEXT("Rock"),.75f,420.f}},
    {TEXT("wood"),{TEXT("885E3E"),.71f,0.f,TEXT("Rock"),.28f,185.f}},
    {TEXT("leaf"),{TEXT("416B39"),.88f,0.f,TEXT("Leaves"),.86f,460.f}},
    {TEXT("leaf2"),{TEXT("5B8435"),.9f,0.f,TEXT("Leaves"),.8f,490.f}},
    {TEXT("leaf3"),{TEXT("83964D"),.9f,0.f,TEXT("Leaves"),.74f,420.f}},
    {TEXT("leaf4"),{TEXT("255641"),.84f,0.f,TEXT("Leaves"),.77f,370.f}},
    {TEXT("leaf5"),{TEXT("A4B752"),.86f,0.f,TEXT("Leaves"),.87f,393.f}},
    {TEXT("shade"),{TEXT("464B4E"),.89f,.04f,TEXT("Concrete"),.65f,298.f}},
    {TEXT("stucco"),{TEXT("DFBFAF"),.81f,0.f,TEXT("Concrete"),.55f,280.f}},
    {TEXT("glass2"),{TEXT("173842"),.15f,.52f}},
    {TEXT("window2"),{TEXT("978E80"),.29f,.38f}},
    {TEXT("facade"),{TEXT("A59481"),.76f,.06f,TEXT("Rock"),.55f,460.f}},
    {TEXT("roof"),{TEXT("434C50"),.91f,.02f,TEXT("Asphalt"),.62f,520.f}},
    {TEXT("reed"),{TEXT("899140"),.94f,0.f,TEXT("Grass"),.67f,240.f}},
    {TEXT("cladding"),{TEXT("BCC6C8"),.46f,.48f,TEXT("Concrete"),.18f,220.f}},
    {TEXT("rust"),{TEXT("935130"),.77f,.11f,TEXT("Rock"),.91f,75.f}},
    {TEXT("weathered"),{TEXT("83867D"),.92f,.02f,TEXT("Concrete"),.8f,211.f}},
    {TEXT("bolt"),{TEXT("9BA09E"),.41f,.76f}},
    {TEXT("joint"),{TEXT("363633"),.81f,.11f,TEXT("Rock"),.51f,86.f}},
    {TEXT("moss"),{TEXT("475532"),.9f,0.f,TEXT("Grass"),.82f,125.f}},
    {TEXT("grime"),{TEXT("55493C"),.75f,.01f,TEXT("Rock"),.74f,140.f}},
    {TEXT("brick"),{TEXT("B38062"),.9f,0.f,TEXT("Concrete"),.52f,280.f}},
    {TEXT("sand"),{TEXT("CEB890"),.9f,0.f,TEXT("Rock"),.55f,580.f}},
    {TEXT("water"),{TEXT("163C43"),.17f,.17f}},
    {TEXT("rain"),{TEXT("B9CCD8"),.68f}},
    {TEXT("wind"),{TEXT("79E8DE"),.3f}}
};
}
UMaterialInstanceDynamic* AScenarioStudioGameMode::Surface(const FString& Key)
{
    if(auto* Known=Surfaces.Find(Key))return Known->Get();
    const TCHAR* MatPath=Key==TEXT("cloud")?TEXT("/ScenarioStudio/Materials/M_StudioSky.M_StudioSky"):
        Key==TEXT("water")?TEXT("/ScenarioStudio/Materials/M_StudioWater.M_StudioWater"):TEXT("/ScenarioStudio/Materials/M_StudioSurface.M_StudioSurface");
    auto* Parent=LoadObject<UMaterialInterface>(nullptr,MatPath);
    if(!Parent){UE_LOG(LogTemp,Error,TEXT("Missing Scenario Studio material %s"),MatPath);return nullptr;}
    auto* M=UMaterialInstanceDynamic::Create(Parent,this);
    Surfaces.Add(Key,M);
    if(Key==TEXT("cloud"))return M;
    const auto* Style=Library.Find(Key);
    if(!Style){UE_LOG(LogTemp,Warning,TEXT("Unknown surface %s"),*Key);return M;}
    const auto Color=FLinearColor::FromSRGBColor(FColor::FromHex(Style->Hex));
    M->SetVectorParameterValue(TEXT("Tint"),Color);
    M->SetScalarParameterValue(TEXT("Rough"),Style->Roughness);
    M->SetScalarParameterValue(TEXT("Metal"),Style->Metallic);
    M->SetScalarParameterValue(TEXT("Patina"),Key==TEXT("concrete")?1.f:Key==TEXT("steel")?.4f:Style->Texture?.6f:0.f);
    if(Style->Texture)
    {
        const FString Path=FString::Printf(TEXT("/ScenarioStudio/Materials/T_%s.T_%s"),Style->Texture,Style->Texture);
        if(auto* Texture=LoadObject<UTexture2D>(nullptr,*Path))
        {
            M->SetTextureParameterValue(TEXT("Detail"),Texture);
            for(const TCHAR* Suffix:{TEXT("N"),TEXT("ARM")})
            {
                const FString Asset=FString::Printf(TEXT("T_%s_%s"),Style->Texture,Suffix);
                const FString MapPath=FString::Printf(TEXT("/ScenarioStudio/Materials/%s.%s"),*Asset,*Asset);
                if(auto* Tex=LoadObject<UTexture2D>(nullptr,*MapPath))
                    M->SetTextureParameterValue(*Suffix=='N'?TEXT("Bump"):TEXT("Masks"),Tex);
            }
            M->SetScalarParameterValue(TEXT("Period"),Style->Period);
            M->SetScalarParameterValue(TEXT("Blend"),Style->Blend);
        }
    }
    return M;
}
UInstancedStaticMeshComponent* AScenarioStudioGameMode::GetBatch(const FString& Name,const FString& Shape,const FString& Mat)
{
    if(auto* Known=Batches.Find(Name))return Known->Get();
    UStaticMesh* Mesh=Primitives.FindRef(Shape);
    if(!Mesh)
    {
        const FString Path=FString::Printf(TEXT("/Engine/BasicShapes/%s.%s"),*Shape,*Shape);
        Mesh=LoadObject<UStaticMesh>(nullptr,*Path);
        check(Mesh);
        Primitives.Add(Shape,Mesh);
    }
    auto* Inst=NewObject<UInstancedStaticMeshComponent>(this);
    Inst->SetMobility(EComponentMobility::Movable);
    Inst->SetStaticMesh(Mesh);
    Inst->SetMaterial(0,Surface(Mat));
    Inst->SetCollisionEnabled(ECollisionEnabled::NoCollision);
    Inst->SetCanEverAffectNavigation(false);
    Inst->SetGenerateOverlapEvents(false);
    Inst->SetCastShadow(Mat!=TEXT("rain")&&Mat!=TEXT("wind")&&Mat!=TEXT("water")&&Mat!=TEXT("marking")&&Mat!=TEXT("cloud"));
    Inst->RegisterComponent();
    Batches.Add(Name,Inst);
    return Inst;
}
bool AScenarioStudioGameMode::IsStudioOccluded(FVector From,FVector To) const
{
    const FBox Unit(FVector(-50.),FVector(50.));
    auto Crosses=[&](const FTransform& T)
    {
        const FVector A=T.InverseTransformPosition(From);
        const FVector B=T.InverseTransformPosition(To);
        return FMath::LineBoxIntersection(Unit,A,B,B-A);
    };
    return BridgeSolids.ContainsByPredicate(Crosses)||BankSolids.ContainsByPredicate(Crosses);
}
void AScenarioStudioGameMode::Flush(const FString& Part,const FStudioGeometry& Data)
{
    auto& Solids=Part==TEXT("Bridge.")?BridgeSolids:BankSolids;
    Solids.Reset();
    for(auto& It:Batches)if(It.Key.StartsWith(Part))It.Value->ClearInstances();
    for(const auto& It:Data.Batches)
    {
        FString Mesh,Mat;
        It.Key.Split(TEXT("/"),&Mesh,&Mat);
        auto* Inst=GetBatch(Part+It.Key,Mesh,Mat);
        const auto B=Inst->GetStaticMesh()->GetBounds();
        const FVector Normalizer=FVector(50.0)/B.BoxExtent;
        TArray<FTransform> Transforms;Transforms.Reserve(It.Value.Num());
        for(const FTransform& T:It.Value)
        {
            const FVector Scale=T.GetScale3D()*Normalizer;
            // Visibility of the label anchor only. No collision or flight model.
            if(Mesh==TEXT("Cube")&&Mat!=TEXT("water")&&Scale.GetMin()>.17&&Scale.GetMax()>2.9)
                Solids.Add(T);
            Transforms.Emplace(T.GetRotation(),T.GetLocation()-T.GetRotation().RotateVector(Scale*B.Origin),Scale);
        }
        Inst->AddInstances(Transforms,false,true,false);
    }
}
void AScenarioStudioGameMode::BuildScene(const FStudioParams& Next)
{
    const bool River=!bBuilt||Params.WaterWidth!=Next.WaterWidth||Params.WaterLevel!=Next.WaterLevel;
    const bool Bridge=River||Params.BridgeWidth!=Next.BridgeWidth||Params.BridgeHeight!=Next.BridgeHeight||Params.RoadWidth!=Next.RoadWidth;
    if(!bBuilt)
    {
        // Native SkyAtmosphere supplies the clear sky. This layer carries the moving cloud cover.
        GetBatch(TEXT("Atmosphere.Clouds"),TEXT("Cube"),TEXT("cloud"))->AddInstance(
            FTransform(FQuat::Identity,FVector(0,0,115000),FVector(28000.,28000.,.5)),true);
    }
    bool Banks=River||Params.Seed!=Next.Seed||Params.Task!=Next.Task||Params.RoadWidth!=Next.RoadWidth||Params.Objects.Num()!=Next.Objects.Num();
    for(int32 I=0;!Banks&&I<Params.Objects.Num();I++)
    {
        const auto& A=Params.Objects[I];const auto& B=Next.Objects[I];
        Banks=A.Id!=B.Id||A.Kind!=B.Kind||A.X!=B.X||A.Y!=B.Y||A.Z!=B.Z||A.W!=B.W||A.H!=B.H||A.D!=B.D||A.Yaw!=B.Yaw||A.Variant!=B.Variant;
    }
    const bool Relight=!bBuilt||Params.bNight!=Next.bNight||Params.Light!=Next.Light||Params.Weather!=Next.Weather||
        Params.Sun!=Next.Sun||Params.Brightness!=Next.Brightness||Params.SunElevation!=Next.SunElevation||Params.Rain()!=Next.Rain();
    Params=Next;
    if(Bridge)
    {
        FStudioGeometry G;
        BuildStudioBridge(G,Params);
        G.Box({0,0,Params.WaterLevel-.16},{Params.WaterWidth,2400,.32},"water");
        Flush(TEXT("Bridge."),G);++BridgeUpdates;
    }
    if(Banks)
    {
        bAircraftDirty=true;
        FStudioGeometry G;
        BuildStudioBanks(G,Params);
        Flush(TEXT("Banks."),G);++BankUpdates;
    }
    LightScene(Relight);
    bBuilt=true;
}
void AScenarioStudioGameMode::LightScene(bool Force)
{
    const bool Night=Params.bNight,Dusk=!Night&&Params.Light==1,Strong=!Night&&Params.Light==2;
    const bool Wet=Params.Rain()>0,Cloudy=Params.Weather!=TEXT("clear");
    const float Bright=Params.Brightness*.01f;
    const float Alt=Night?28.f:float(Params.SunElevation);
    const float SunStrength=Bright*(Night?.41f:Dusk?3.4f:Strong?8.f:4.3f)*(Wet?.36f/(1.f+Params.Rain()*.072f):Cloudy?.43f:1.f);
    SunLight->SetIntensity(SunStrength);
    SunLight->SetLightColor(Night?FLinearColor(.34f,.49f,1):Dusk?FLinearColor(1,.55f,.27f):Cloudy?FLinearColor(.81f,.87f,1):FLinearColor(1,.948f,.84f));
    SunLight->SetWorldRotation(FRotator(-Alt,Params.Sun+90.,0));
    SunLight->SetLightSourceAngle(Cloudy?5.f:1.f);
    Ambient->SetIntensity(Bright*(Night?.89f:Dusk?.83f:Wet?.97f:.76f));
    Ambient->SetLightColor(Night?FLinearColor(.24f,.34f,.72f):Dusk?FLinearColor(.58f,.72f,.99f):FLinearColor(.91f,.95f,1.f));
    if(Force)bSkyDirty=true;
    // Uniform-path starting point for the artist-controlled UE height fog.
    Mist->SetFogDensity(float(FMath::Clamp(43.21928/Params.Visibility,.004,.85)));
    Mist->SetFogHeightFalloff(.016f);
    Mist->SetFogInscatteringColor(Night?FLinearColor(.018f,.027f,.06f):Dusk?FLinearColor(.58f,.29f,.182f):Wet?FLinearColor(.25f,.31f,.37f):FLinearColor(.35f,.51f,.68f));
    Mist->SetStartDistance(15.f);
    if(auto* Clouds=Surface(TEXT("cloud")))
        Clouds->SetVectorParameterValue(TEXT("SkyTint"),(Night?FLinearColor(.007f,.011f,.025f):Dusk?FLinearColor(.96f,.51f,.30f):Wet?FLinearColor(.24f,.30f,.36f):Cloudy?FLinearColor(.62f,.7f,.77f):FLinearColor(1.18f,1.16f,1.13f))*Bright);
    for(auto& It:Surfaces)
    {
        const auto* Style=Library.Find(It.Key);
        if(!Style)continue;
        const bool Glass=It.Key.StartsWith(TEXT("glass"))||It.Key.StartsWith(TEXT("window")),Water=It.Key==TEXT("water");
        float Rough=Style->Roughness;
        FLinearColor Glow=FLinearColor::Black;
        if(Glass||Water)
        {
            const float Shine=.01f*(Glass?Params.GlassGlint:Params.WaterGlint);
            Rough=FMath::Lerp(Water?.24f:.4f,.037f,Shine)+(Water?.002f*Params.Wind:0.f);
            It.Value->SetScalarParameterValue(TEXT("Metal"),.04f+Shine*(Glass?.6f:.36f));
            Glow=FLinearColor(.42f,.68f,.82f)*(Bright*Shine*(Strong?.21f:Night?.003f:.016f));
            if(Glass)
            {
                It.Value->SetScalarParameterValue(TEXT("RoomLights"),(Night||Dusk)?1.f:0.f);
                if(Night||Dusk) Glow+=FLinearColor(.26f,.18f,.11f)*(It.Key==TEXT("window")?.79f:.32f);
            }
        }
        const float Exposed=(It.Key==TEXT("asphalt")||It.Key==TEXT("paving")||It.Key==TEXT("roof"))?1.f:
            (It.Key==TEXT("concrete")||It.Key==TEXT("rock")||It.Key==TEXT("weathered"))?.59f:.0f;
        if(!Water)
        {
            It.Value->SetScalarParameterValue(TEXT("Wet"),Exposed*Params.WetSurface());
            It.Value->SetScalarParameterValue(TEXT("WaterLevel"),Params.WaterLevel);
        }
        if(It.Key==TEXT("light"))Glow=FLinearColor(1,.74f,.38f)*(Night?10.f:Dusk?4.f:.5f);
        if(It.Key==TEXT("railLight"))Glow=FLinearColor(.48f,.77f,1.f)*(Night?2.8f:Dusk?1.6f:0.f);
        if(Night&&It.Key==TEXT("steel"))Glow=FLinearColor(.033f,.067f,.094f)*Bright;
        if(Night&&It.Key==TEXT("concrete"))Glow=FLinearColor(.008f,.014f,.02f)*Bright;
        if(It.Key==TEXT("rain"))Glow=FLinearColor(.19f,.26f,.31f);
        if(It.Key==TEXT("wind"))Glow=FLinearColor(.12f,.86f,.75f);
        It.Value->SetScalarParameterValue(TEXT("Rough"),Rough);
        It.Value->SetVectorParameterValue(TEXT("Glow"),Glow);
    }
    const double A=FMath::DegreesToRadians(Params.Direction);
    if(auto* M=Surface(TEXT("water")))
    {
        M->SetVectorParameterValue(TEXT("Flow"),FLinearColor(FMath::Sin(A)*Params.Wind*.13,-FMath::Cos(A)*Params.Wind*.13,0));
        M->SetVectorParameterValue(TEXT("Shore"),FLinearColor(.5*Params.WaterWidth,.5*Params.BridgeWidth+2.75,FMath::Sqrt(Params.Rain()/60.)));
    }
    // Local pools of light at the approach fixtures. No baked map lighting.
    int32 Idx=0;
    for(double S:{-1.,1.})for(double D:{-1.,1.})for(double Offset:{6.,18.})
    {
        if(Idx==Lamps.Num())
        {
            auto* Lamp=NewObject<UPointLightComponent>(this);
            Lamp->SetMobility(EComponentMobility::Movable);
            Lamp->SetCastShadows(false);
            Lamp->SetLightColor(FLinearColor(1.f,.71f,.42f));
            Lamp->SetIntensityUnits(ELightUnits::Candelas);
            Lamp->SetAttenuationRadius(2000);
            Lamp->SetSourceRadius(30);
            Lamp->RegisterComponent();
            Lamps.Add(Lamp);
        }
        auto* Lamp=Lamps[Idx++].Get();
        Lamp->SetWorldLocation(StudioWorld({S*(.76*Params.WaterWidth+20.-Offset),D*(Params.BridgeWidth*.432-2.66),Params.BridgeHeight+8.72}));
        Lamp->SetIntensity(Night?230.f:Dusk?120.f:0.f);
    }
}
