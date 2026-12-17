#include "StudioValidation.h"

#include "Dom/JsonValue.h"
#include "Math/UnrealMathUtility.h"

namespace StudioValidation
{
using FObject = TSharedPtr<FJsonObject>;
using FValue = TSharedPtr<FJsonValue>;
using FValues = TArray<FValue>;

// TryGetNumber/TryGetBool also accept some strings. Only accept actual JSON
// numbers/booleans; preserve the exact types of the scene-config.js contract.
static FValue Read(const FObject& Obj, const TCHAR* Key, EJson Type)
{
    const FValue V = Obj->TryGetField(FStringView(Key));
    return V.IsValid() && V->Type == Type ? V : FValue();
}

static bool String(const FObject& Obj, const TCHAR* Key, FString& Out)
{
    const FValue V = Read(Obj,Key,EJson::String);
    return V.IsValid() && V->TryGetString(Out);
}

static bool Same(const FObject& Obj, const TCHAR* Key, const TCHAR* Expected)
{
    FString Value;
    return String(Obj,Key,Value) && Value.Equals(Expected,ESearchCase::CaseSensitive);
}

static bool Boolean(const FObject& Obj, const TCHAR* Key, bool& Out)
{
    const FValue V = Read(Obj,Key,EJson::Boolean);
    return V.IsValid() && V->TryGetBool(Out);
}

static bool Number(const FObject& Obj, const TCHAR* Key, double Min, double Max, double& Out)
{
    const FValue V = Read(Obj,Key,EJson::Number);
    return V.IsValid() && V->TryGetNumber(Out) && FMath::IsFinite(Out) && Out >= Min && Out <= Max;
}

template<typename T>
static bool Integer(const FObject& Obj, const TCHAR* Key, int32 Min, int32 Max, T& Out)
{
    double Value = 0.;
    if (!Number(Obj,Key,Min,Max,Value) || Value != static_cast<int32>(Value)) return false;
    Out = static_cast<T>(Value);
    return true;
}

static FObject Object(const FValue& V, int32 Size)
{
    const FObject* Value = nullptr;
    if (!V.IsValid() || V->Type != EJson::Object || !V->TryGetObject(Value) ||
        !Value || !Value->IsValid() || (*Value)->Values.Num() != Size) return {};
    return *Value;
}

static const FValues* Array(const FObject& Obj, const TCHAR* Key)
{
    const FValue V = Read(Obj,Key,EJson::Array);
    const FValues* Value = nullptr;
    return V.IsValid() && V->TryGetArray(Value) ? Value : nullptr;
}

static bool ValidId(const FString& Id)
{
    if (Id.IsEmpty() || Id.Len() > 96) return false;
    for (int32 I = 0; I < Id.Len(); ++I)
    {
        const TCHAR C = Id[I];
        if ((C >= '0' && C <= '9') || (C >= 'a' && C <= 'z') || (C >= 'A' && C <= 'Z')) continue;
        if (I == 0 || (C != '-' && C != '_')) return false;
    }
    return true;
}

static bool Frame(const FObject& Root)
{
    const FObject Axes = Object(Read(Root,TEXT("coordinateFrame"),EJson::Object),4);
    const FObject Units = Object(Read(Root,TEXT("units"),EJson::Object),3);
    const FObject Bounds = Object(Read(Root,TEXT("bounds"),EJson::Object),6);
    double N = 0.;
    return Axes.IsValid() && Units.IsValid() && Bounds.IsValid()
        && Same(Axes,TEXT("axes"),TEXT("ENU"))
        && Same(Axes,TEXT("origin"),TEXT("river-center"))
        && Same(Axes,TEXT("verticalDatum"),TEXT("water"))
        && Same(Axes,TEXT("heading"),TEXT("north-clockwise"))
        && Same(Units,TEXT("length"),TEXT("m"))
        && Same(Units,TEXT("angle"),TEXT("deg"))
        && Same(Units,TEXT("wind"),TEXT("m/s"))
        && Number(Bounds,TEXT("minX"),-300,-300,N) && Number(Bounds,TEXT("maxX"),300,300,N)
        && Number(Bounds,TEXT("minY"),-330,-330,N) && Number(Bounds,TEXT("maxY"),330,330,N)
        && Number(Bounds,TEXT("minZ"),0,0,N) && Number(Bounds,TEXT("maxZ"),200,200,N);
}

struct FCounts
{
    int32 Buildings = 0, Trees = 0, Obstacles = 0, Drones = 0;
};

static bool Parameters(const FObject& P, FStudioParams& R, FCounts& Counts)
{
    // Generation-only fields are validated too. Explicit object records, not
    // regeneration, are authoritative for the current geometry.
    int32 Ignored = 0;
    return P.IsValid()
        && Integer(P,TEXT("buildingCount"),0,80,Counts.Buildings)
        && Integer(P,TEXT("density"),1,3,Ignored)
        && Integer(P,TEXT("buildingHeight"),8,100,Ignored)
        && Integer(P,TEXT("spacing"),0,16,Ignored)
        && Integer(P,TEXT("bridgeHeight"),8,36,R.BridgeHeight)
        && Integer(P,TEXT("bridgeWidth"),12,32,R.BridgeWidth)
        && Integer(P,TEXT("treeCount"),0,200,Counts.Trees)
        && (Same(P,TEXT("treeLayout"),TEXT("bank")) || Same(P,TEXT("treeLayout"),TEXT("park"))
            || Same(P,TEXT("treeLayout"),TEXT("mixed")))
        && Integer(P,TEXT("roadWidth"),6,24,R.RoadWidth)
        && Integer(P,TEXT("waterWidth"),44,140,R.WaterWidth)
        && Integer(P,TEXT("obstacleCount"),0,18,Counts.Obstacles)
        && Integer(P,TEXT("light"),0,2,R.Light)
        && Boolean(P,TEXT("night"),R.bNight)
        && Integer(P,TEXT("brightness"),20,160,R.Brightness)
        && Integer(P,TEXT("sun"),0,359,R.Sun)
        && Integer(P,TEXT("waterGlint"),0,100,R.WaterGlint)
        && Integer(P,TEXT("glassGlint"),0,100,R.GlassGlint)
        && Integer(P,TEXT("fog"),0,100,R.Fog)
        && String(P,TEXT("weather"),R.Weather)
        && (R.Weather.Equals(TEXT("clear"),ESearchCase::CaseSensitive)
            || R.Weather.Equals(TEXT("overcast"),ESearchCase::CaseSensitive)
            || R.Weather.Equals(TEXT("rain"),ESearchCase::CaseSensitive))
        && Integer(P,TEXT("wind"),0,12,R.Wind)
        && Integer(P,TEXT("direction"),0,359,R.Direction)
        && Integer(P,TEXT("count"),5,7,Counts.Drones)
        && (Same(P,TEXT("formation"),TEXT("line")) || Same(P,TEXT("formation"),TEXT("arc"))
            || Same(P,TEXT("formation"),TEXT("grid")))
        && Integer(P,TEXT("groupX"),-80,80,Ignored) && Integer(P,TEXT("groupY"),-80,80,Ignored)
        && Integer(P,TEXT("altitude"),8,90,Ignored) && Boolean(P,TEXT("labels"),R.bLabels)
        && (Same(P,TEXT("layout"),TEXT("A")) || Same(P,TEXT("layout"),TEXT("B")))
        && Integer(P,TEXT("seconds"),5,60,Ignored) && Integer(P,TEXT("rounds"),1,24,Ignored);
}

static bool Objects(const FValues* Values, const FCounts& Counts, FStudioParams& R)
{
    if (!Values || Values->Num() != Counts.Buildings+Counts.Trees+Counts.Obstacles+Counts.Drones) return false;
    TMap<FString,FString> Expected;
    Expected.Reserve(Values->Num());
    for (int32 I = 1; I <= Counts.Buildings; ++I) Expected.Add(FString::Printf(TEXT("B%02d"),I),TEXT("building"));
    for (int32 I = 1; I <= Counts.Trees; ++I) Expected.Add(FString::Printf(TEXT("T%03d"),I),TEXT("tree"));
    for (int32 I = 1; I <= Counts.Obstacles; ++I) Expected.Add(FString::Printf(TEXT("O%02d"),I),TEXT("obstacle"));
    for (int32 I = 1; I <= Counts.Drones; ++I) Expected.Add(FString::Printf(TEXT("U%02d"),I),TEXT("drone"));
    R.Objects.Reserve(Values->Num());
    for (const FValue& Item : *Values)
    {
        const FObject O = Object(Item,10);
        FStudioObject Row;
        if (!O.IsValid() || !String(O,TEXT("id"),Row.Id) || !String(O,TEXT("kind"),Row.Kind)) return false;
        if (Row.Id.Len() < 3 || Row.Id.Len() > 4 || Row.Id[0] < 'A' || Row.Id[0] > 'Z') return false;
        for (int32 I = 1; I < Row.Id.Len(); ++I)
            if (Row.Id[I] < '0' || Row.Id[I] > '9') return false;
        FString Kind;
        if (!Expected.RemoveAndCopyValue(Row.Id,Kind) || !Row.Kind.Equals(Kind,ESearchCase::CaseSensitive)) return false;
        if (!Number(O,TEXT("x"),-300,300,Row.X) || !Number(O,TEXT("y"),-330,330,Row.Y)
            || !Number(O,TEXT("z"),0,200,Row.Z) || (Row.Id[0] != 'U' && Row.Z != 3.)
            || !Number(O,TEXT("w"),0,200,Row.W) || Row.W <= 0.
            || !Number(O,TEXT("d"),0,200,Row.D) || Row.D <= 0.
            || !Number(O,TEXT("h"),0,200,Row.H) || Row.H <= 0.
            || !Number(O,TEXT("yaw"),0,360,Row.Yaw) || Row.Yaw >= 360.
            || !Integer(O,TEXT("variant"),0,4,Row.Variant)) return false;
        R.Objects.Add(MoveTemp(Row));
    }
    return Expected.Num() == 0;
}
}

bool ParseStudioScene(const TSharedPtr<FJsonObject>& Root, FStudioParams& Out, FString& Error)
{
    using namespace StudioValidation;
    FStudioParams Parsed;
    Error = TEXT("Invalid Scenario Studio v1 scene header");
    const bool Extended=Root.IsValid()&&Same(Root,TEXT("schemaVersion"),TEXT("1.1"));
    if (!Root.IsValid() || Root->Values.Num() != 13
        || (!Extended&&!Same(Root,TEXT("schemaVersion"),TEXT("1.0"))) || !Same(Root,TEXT("generatorVersion"),TEXT("1.0"))
        || !String(Root,TEXT("sceneId"),Parsed.SceneId) || !ValidId(Parsed.SceneId)
        || !String(Root,TEXT("name"),Parsed.Name) || Parsed.Name.Len() > 128 || Parsed.Name.TrimStartAndEnd().IsEmpty()
        || !Integer(Root,TEXT("task"),0,3,Parsed.Task) || !Integer(Root,TEXT("level"),1,3,Parsed.Level)
        || !Integer(Root,TEXT("seed"),1,9999,Parsed.Seed)) return false;
    Error = TEXT("Invalid coordinate frame, units or bounds");
    if (!Frame(Root)) return false;
    Error = TEXT("Invalid scene asset reference");
    const FValues* Assets = Array(Root,TEXT("assets"));
    FString Resource;
    if (!Assets || Assets->Num() != 1 || !(*Assets)[0].IsValid() || (*Assets)[0]->Type != EJson::String
        || !(*Assets)[0]->TryGetString(Resource) || !Resource.Equals(TEXT("./scene-renderer.js"),ESearchCase::CaseSensitive)) return false;
    Error = TEXT("Invalid or unsupported scene parameters");
    FCounts Counts;
    const FObject P=Object(Read(Root,TEXT("params"),EJson::Object),Extended?37:30);
    if (!Parameters(P,Parsed,Counts)) return false;
    Parsed.Visibility=FMath::Clamp(FMath::RoundToDouble(10000.*FMath::Exp(-.05298*Parsed.Fog)),50.,10000.);
    Parsed.SunElevation=Parsed.Light==1?9.:Parsed.Light==2?27.:42.;
    if(Extended)
    {
        int32 Cm=0,CurrentCms=0;
        Error=TEXT("Invalid environmental parameters");
        if(!Integer(P,TEXT("waterLevelCm"),-60,150,Cm)||!Integer(P,TEXT("currentCms"),-200,200,CurrentCms)||
           !Integer(P,TEXT("wetness"),0,100,Parsed.Wetness)||!Integer(P,TEXT("rainRate"),0,60,Parsed.RainRate)||
           !Integer(P,TEXT("visibilityM"),50,10000,Parsed.Visibility)||!Integer(P,TEXT("gust"),0,8,Parsed.Gust)||
           !Integer(P,TEXT("sunElevation"),3,85,Parsed.SunElevation))return false;
        Parsed.WaterLevel=Cm*.01;Parsed.Current=CurrentCms*.01;
    }
    Error = TEXT("Invalid scene objects, dimensions, IDs or counts");
    if (!Objects(Array(Root,TEXT("objects")),Counts,Parsed)) return false;
    Out = MoveTemp(Parsed);
    Error.Reset();
    return true;
}
