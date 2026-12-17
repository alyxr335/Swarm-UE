#include "ScenarioStudioGameMode.h"
#include "StudioValidation.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonSerializer.h"
#include "HttpServerModule.h"
#include "HttpServerRequest.h"
#include "HttpServerResponse.h"
#include "IHttpRouter.h"
#include "Misc/FileHelper.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "UnrealClient.h"

namespace
{
FString SerializeStudio(const TSharedRef<FJsonObject>& O)
{
    FString S;
    FJsonSerializer::Serialize(O,TJsonWriterFactory<>::Create(&S));
    return S;
}
FString HeaderOf(const FHttpServerRequest& R, const TCHAR* Key)
{
    for(const auto& It:R.Headers)
        if(It.Key.Equals(Key,ESearchCase::IgnoreCase) && !It.Value.IsEmpty())return It.Value[0].TrimStartAndEnd();
    return {};
}
bool ValidName(const FString& S)
{
    if(S.IsEmpty()||S.Len()>96)return false;
    for(TCHAR C:S)if(!(FChar::IsAlnum(C)||C=='-'||C=='_'))return false;
    return true;
}

// An optional visualization layer on the isolated preview transport. No vehicle
// commands and no changes to the study preset or stored scene schema.
bool ReadStudioPoint(const TSharedPtr<FJsonValue>& Value,FVector& Result)
{
    const TArray<TSharedPtr<FJsonValue>>* Parts=nullptr;
    if(!Value.IsValid()||!Value->TryGetArray(Parts)||!Parts||Parts->Num()!=3)return false;
    for(int32 Axis=0;Axis<3;++Axis)
    {
        const auto& N=(*Parts)[Axis];
        double V=0;
        if(!N.IsValid()||N->Type!=EJson::Number||!N->TryGetNumber(V)||!FMath::IsFinite(V)||
           V < (Axis==2?-5.:-400.) || V > (Axis==2?250.:400.))return false;
        Result[Axis]=V;
    }
    return true;
}
bool ReadStudioMission(const TSharedPtr<FJsonObject>& Msg,const FStudioParams& Scene,FStudioMission& Result)
{
    if(!Msg->HasField(TEXT("mission")))return true;
    const TSharedPtr<FJsonObject>* Layer=nullptr;
    if(!Msg->TryGetObjectField(TEXT("mission"),Layer)||!Layer||!Layer->IsValid())return false;
    const auto& M=*Layer;
    const TArray<TSharedPtr<FJsonValue>>* Tracks=nullptr;
    if(!M->TryGetStringField(TEXT("focus"),Result.Focus)||
       !M->TryGetStringField(TEXT("camera"),Result.Camera)||
       !(Result.Camera==TEXT("overview")||Result.Camera==TEXT("follow")||Result.Camera==TEXT("onboard"))||
       !M->HasTypedField<EJson::Boolean>(TEXT("running"))||!M->TryGetBoolField(TEXT("running"),Result.bRunning)||
       !M->HasTypedField<EJson::Number>(TEXT("duration"))||!M->TryGetNumberField(TEXT("duration"),Result.Duration)||
       !M->HasTypedField<EJson::Number>(TEXT("time"))||!M->TryGetNumberField(TEXT("time"),Result.Time)||
       !(Result.Duration>=1 && Result.Duration<=600 && Result.Time>=0 && Result.Time<=Result.Duration)||
       !M->TryGetArrayField(TEXT("tracks"),Tracks)||!Tracks)return false;
    const int32 Count=Scene.Objects.FilterByPredicate([](const FStudioObject& O){return O.Kind==TEXT("drone");}).Num();
    if(Tracks->Num()!=Count||Count<5||Count>7)return false;
    bool bFoundFocus=false;
    for(const auto& Value:*Tracks)
    {
        if(!Value.IsValid()||Value->Type!=EJson::Object)return false;
        const auto& T=Value->AsObject();
        FStudioTrack Track;
        const TArray<TSharedPtr<FJsonValue>>* Points=nullptr;
        if(!T.IsValid()||!T->TryGetStringField(TEXT("id"),Track.Id)||
           Track.Id!=FString::Printf(TEXT("U%02d"),Result.Tracks.Num()+1)||
           !T->TryGetStringField(TEXT("name"),Track.Name)||Track.Name.IsEmpty()||Track.Name.Len()>48||
           !ReadStudioPoint(T->TryGetField(TEXT("target")),Track.Target)||
           !T->TryGetArrayField(TEXT("points"),Points)||!Points||Points->Num()<3||Points->Num()>8)return false;
        for(TCHAR Ch:Track.Name)if(Ch<32)return false;
        for(const auto& P:*Points)
        {
            FVector V;
            if(!ReadStudioPoint(P,V)||V.Z<0.||V.Equals(Track.Target,.001))return false;
            Track.Points.Add(V);
        }
        if(T->HasField(TEXT("draft"))&&(!T->HasTypedField<EJson::Boolean>(TEXT("draft"))||
           !T->TryGetBoolField(TEXT("draft"),Track.bDraft)))return false;
        if(Track.bDraft && (Track.Id!=Result.Focus||Result.bRunning))return false;
        if(Track.bDraft)
        {
            const TArray<TSharedPtr<FJsonValue>>* Baseline=nullptr;
            if(!T->TryGetArrayField(TEXT("baseline"),Baseline)||!Baseline||Baseline->Num()<3||Baseline->Num()>8)return false;
            for(const auto& P:*Baseline)
            {
                FVector V;
                if(!ReadStudioPoint(P,V)||V.Z<0.)return false;
                Track.Baseline.Add(V);
            }
        }
        if(T->HasField(TEXT("area")))
        {
            const TArray<TSharedPtr<FJsonValue>>* Area=nullptr;
            if(!T->TryGetArrayField(TEXT("area"),Area)||!Area||Area->Num()!=4)return false;
            double MinZ=Track.Points[0].Z;
            for(const FVector& At:Track.Points)MinZ=FMath::Min(MinZ,At.Z);
            for(const auto& P:*Area)
            {
                const TArray<TSharedPtr<FJsonValue>>* XY=nullptr;
                if(!P.IsValid()||!P->TryGetArray(XY)||!XY||XY->Num()!=2)return false;
                TArray<TSharedPtr<FJsonValue>> XYZ=*XY;
                XYZ.Add(MakeShared<FJsonValueNumber>(MinZ));
                FVector V;
                if(!ReadStudioPoint(MakeShared<FJsonValueArray>(XYZ),V))return false;
                Track.Area.Add(V);
            }
        }
        bFoundFocus|=Track.Id==Result.Focus;
        Result.Tracks.Add(MoveTemp(Track));
    }
    return bFoundFocus;
}
}
FString AScenarioStudioGameMode::StateJson() const
{
    auto R=MakeShared<FJsonObject>();
    R->SetStringField(TEXT("product"),TEXT("ScenarioStudio"));
    R->SetStringField(TEXT("studioVersion"),TEXT("1.1"));
    R->SetNumberField(TEXT("cameraVersion"),2);
    R->SetNumberField(TEXT("missionVersion"),1);
    if(const FStudioTrack* FocusTrack=Mission.Find(Mission.Focus))
    {
        R->SetBoolField(TEXT("draft"),FocusTrack->bDraft);
        R->SetNumberField(TEXT("areaPoints"),FocusTrack->Area.Num());
        R->SetNumberField(TEXT("routePoints"),FocusTrack->Points.Num());
        const FVector Position=FocusTrack->Sample(Mission.Time,Mission.Duration);
        R->SetNumberField(TEXT("observerX"),Position.X);
        R->SetNumberField(TEXT("observerY"),Position.Y);
        R->SetNumberField(TEXT("observerZ"),Position.Z);
    }
    R->SetNumberField(TEXT("missionCount"),Mission.Tracks.Num());
    R->SetStringField(TEXT("missionFocus"),Mission.Focus);
    R->SetStringField(TEXT("missionCamera"),Mission.Camera);
    R->SetNumberField(TEXT("missionTime"),Mission.Time);
    R->SetBoolField(TEXT("missionRunning"),Mission.bRunning);
    R->SetBoolField(TEXT("backgroundIdle"),bBackgroundCap);
    R->SetBoolField(TEXT("precisionInput"),StudioPointer&&StudioPointer->UsesPrecisionPad());
    if(bEvidence)
    {
        R->SetNumberField(TEXT("radius"),Radius);
        R->SetNumberField(TEXT("yaw"),Yaw);
        R->SetNumberField(TEXT("pitch"),Pitch);
        R->SetNumberField(TEXT("pivotX"),Target.X);
        R->SetNumberField(TEXT("pivotY"),Target.Y);
        R->SetNumberField(TEXT("pivotZ"),Target.Z);
        R->SetNumberField(TEXT("pointerMode"),PointerMode);
    }
    R->SetStringField(TEXT("workspace"),Workspace);
    R->SetBoolField(TEXT("ready"),bBuilt);
    R->SetStringField(TEXT("client"),Client);
    R->SetNumberField(TEXT("revision"),Revision);
    R->SetStringField(TEXT("sceneId"),Params.SceneId);
    R->SetNumberField(TEXT("objects"),Params.Objects.Num());
    R->SetNumberField(TEXT("task"),Params.Task);
    R->SetNumberField(TEXT("bridgeHeight"),Params.BridgeHeight);
    R->SetNumberField(TEXT("bridgeWidth"),Params.BridgeWidth);
    R->SetNumberField(TEXT("roadWidth"),Params.RoadWidth);
    R->SetNumberField(TEXT("waterWidth"),Params.WaterWidth);
    R->SetNumberField(TEXT("wind"),Params.Wind);
    R->SetNumberField(TEXT("direction"),Params.Direction);
    R->SetNumberField(TEXT("windNow"),WindNow());
    R->SetNumberField(TEXT("waterLevelCm"),FMath::RoundToInt(Params.WaterLevel*100.));
    R->SetNumberField(TEXT("currentCms"),FMath::RoundToInt(Params.Current*100.));
    R->SetNumberField(TEXT("gust"),Params.Gust);
    R->SetNumberField(TEXT("visibilityM"),Params.Visibility);
    R->SetNumberField(TEXT("sunElevation"),Params.SunElevation);
    R->SetNumberField(TEXT("rainRate"),Params.RainRate);
    R->SetNumberField(TEXT("rainActive"),Params.Rain());
    R->SetNumberField(TEXT("wetness"),Params.Wetness);
    R->SetNumberField(TEXT("wetFraction"),Params.WetSurface());
    R->SetNumberField(TEXT("clearanceM"),Params.Gap());
    R->SetNumberField(TEXT("transmission100"),Params.Transmission(100.));
    R->SetNumberField(TEXT("brightness"),Params.Brightness);
    R->SetNumberField(TEXT("fog"),Params.Fog);
    R->SetNumberField(TEXT("sun"),Params.Sun);
    R->SetNumberField(TEXT("light"),Params.Light);
    R->SetNumberField(TEXT("waterGlint"),Params.WaterGlint);
    R->SetNumberField(TEXT("glassGlint"),Params.GlassGlint);
    R->SetBoolField(TEXT("night"),Params.bNight);
    R->SetBoolField(TEXT("labels"),Params.bLabels);
    R->SetStringField(TEXT("weather"),Params.Weather);
    R->SetStringField(TEXT("view"),ViewName);
    R->SetStringField(TEXT("selected"),Selected);
    R->SetBoolField(TEXT("playing"),bPlaying);
    R->SetBoolField(TEXT("compare"),bCompare);
    R->SetNumberField(TEXT("bridgeRebuilds"),BridgeUpdates);
    R->SetNumberField(TEXT("bankRebuilds"),BankUpdates);
    R->SetNumberField(TEXT("displayCount"),Params.Objects.FilterByPredicate([](const FStudioObject& O){return O.Kind==TEXT("drone");}).Num());
    return SerializeStudio(R);
}

bool AScenarioStudioGameMode::Receive(const FString& Input,FString& Error)
{
    TSharedPtr<FJsonObject> Message;
    if(!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Input),Message) || !Message) { Error=TEXT("Invalid JSON");return false; }
    FString Author,View,Pick;
    bool Play=false,Compare=false;
    double Index=0;
    const TSharedPtr<FJsonObject>* Scene=nullptr;
    if(!Message->TryGetStringField(TEXT("client"),Author) || !ValidName(Author) ||
       !Message->HasTypedField<EJson::Number>(TEXT("revision")) || !Message->TryGetNumberField(TEXT("revision"),Index) ||
       !(Index>=1 && Index<MAX_int32) || Index!=FMath::FloorToDouble(Index) ||
       !Message->TryGetObjectField(TEXT("scene"),Scene)||!Scene||!Scene->IsValid()||
       !Message->TryGetStringField(TEXT("view"),View)||!Message->TryGetStringField(TEXT("selected"),Pick)||
       !Message->HasTypedField<EJson::Boolean>(TEXT("playing"))||!Message->TryGetBoolField(TEXT("playing"),Play)||
       !Message->HasTypedField<EJson::Boolean>(TEXT("compare"))||!Message->TryGetBoolField(TEXT("compare"),Compare))
    { Error=TEXT("Invalid preview fields");return false; }
    if(View!=TEXT("default")&&View!=TEXT("under")&&View!=TEXT("pier")&&View!=TEXT("top")&&View!=TEXT("keep")&&View!=TEXT("focus"))
    { Error=TEXT("Unknown camera");return false; }
    if(Index<=ClientRevisions.FindRef(Author)){Error=TEXT("Stale revision");return false;}
    FStudioParams Next;
    if(!ParseStudioScene(*Scene,Next,Error))return false;
    if(!Pick.IsEmpty()&&Pick!=TEXT("bridge")&&Pick!=TEXT("water")&&Pick!=TEXT("road")&&
       !Next.Objects.ContainsByPredicate([&](const FStudioObject& O){return O.Id==Pick;}))
    {Error=TEXT("Unknown object");return false;}
    FStudioMission NextMission;
    if(!ReadStudioMission(Message,Next,NextMission)||(!NextMission.Tracks.IsEmpty()&&Play))
    {Error=TEXT("Invalid rehearsal layer");return false;}
    Mission=MoveTemp(NextMission);
    if(!Play||!bPlaying)Seconds=0;
    bPlaying=Play; bCompare=Compare; Selected=Pick; WeatherLast=-1;
    LastInteraction=FPlatformTime::Seconds();
    const bool TrackPier=ViewName==TEXT("pier")&&(Next.BridgeWidth!=Params.BridgeWidth||Next.WaterWidth!=Params.WaterWidth);
    BuildScene(Next);
    if(View!=TEXT("keep"))SetView(View);
    else if(TrackPier)SetView(TEXT("pier"));
    else PlaceCamera();
    MissionFrame(0.f);
    WeatherFrame(0.f);
    if(ClientRevisions.Num()>128)ClientRevisions.Reset();
    Revision=static_cast<int32>(Index);Client=Author;ClientRevisions.Add(Client,Revision);
    return true;
}
void AScenarioStudioGameMode::StartStudioServer()
{
    int32 Port=8766;
    FParse::Value(FCommandLine::Get(),TEXT("StudioPort="),Port);
    if(Port!=8766&&Port!=8767&&Port!=8768)return;
    const FString LocalHost=FString::Printf(TEXT("127.0.0.1:%d"),Port);
    Router=FHttpServerModule::Get().GetHttpRouter(Port,true);
    if(!Router){UE_LOG(LogTemp,Error,TEXT("ScenarioStudio cannot bind to %d"),Port);return;}
    Handler=Router->RegisterRequestPreprocessor(FHttpRequestHandler::CreateWeakLambda(this,[this,LocalHost](const FHttpServerRequest& Req,const FHttpResultCallback& Done)
    {
        const FString Host=HeaderOf(Req,TEXT("Host")), Origin=HeaderOf(Req,TEXT("Origin"));
        auto Finish=[&](TUniquePtr<FHttpServerResponse> Result)
        {
            Result->Headers.Add(TEXT("Cache-Control"),{TEXT("no-store")});
            Result->Headers.Add(TEXT("X-Content-Type-Options"),{TEXT("nosniff")});
            if(Origin==TEXT("null")){
                Result->Headers.Add(TEXT("Access-Control-Allow-Origin"),{TEXT("null")});
                Result->Headers.Add(TEXT("Access-Control-Allow-Methods"),{TEXT("GET, POST, OPTIONS")});
                Result->Headers.Add(TEXT("Access-Control-Allow-Headers"),{TEXT("Content-Type")});
            }
            Done(MoveTemp(Result));return true;
        };
        auto Json=[&](const FString& Text){return Finish(FHttpServerResponse::Create(Text,TEXT("application/json; charset=utf-8")));};
        auto Bad=[&](const FString& Reason)
        {
            auto O=MakeShared<FJsonObject>();O->SetStringField(TEXT("error"),Reason);
            auto R=FHttpServerResponse::Create(SerializeStudio(O),TEXT("application/json"));
            R->Code=EHttpServerResponseCodes::BadRequest;return Finish(MoveTemp(R));
        };
        if(Host!=LocalHost||(!Origin.IsEmpty()&&Origin!=TEXT("null")&&Origin!=FString(TEXT("http://"))+LocalHost))
            return Bad(TEXT("Local preview only"));
        FString Path=Req.FullPath.GetPath();
        using V=EHttpServerRequestVerbs;
        if(Req.Verb==V::VERB_OPTIONS && Path==TEXT("/studio/apply"))return Json(TEXT("{}"));
        if(Path==TEXT("/studio/state")&&Req.Verb==V::VERB_GET)return Json(StateJson());
        if(Path==TEXT("/studio/apply")&&Req.Verb==V::VERB_POST)
        {
            if(!HeaderOf(Req,TEXT("Content-Type")).StartsWith(TEXT("application/json"))||!Req.Body.Num()||Req.Body.Num()>1048576)
                return Bad(TEXT("Expected a JSON scene up to 1 MiB"));
            FUTF8ToTCHAR Data(reinterpret_cast<const ANSICHAR*>(Req.Body.GetData()),Req.Body.Num());
            FString Error;
            if(!Receive(FString(Data.Length(),Data.Get()),Error))return Bad(Error);
            return Json(StateJson());
        }
        if(bEvidence && Path==TEXT("/studio/evidence") && Req.Verb==V::VERB_POST && Origin.IsEmpty())
        {
            CaptureWait=6;
            return Json(StateJson());
        }
        if(Req.Verb!=V::VERB_GET)return Bad(TEXT("Unexpected method"));
        if(Path==TEXT("/"))Path=TEXT("/index.html");
        static const TSet<FString> StaticPaths={TEXT("/index.html"),TEXT("/studio.js"),TEXT("/studio.css"),TEXT("/scene-config.js"),TEXT("/scene-renderer.js"),
            TEXT("/mission.js"),TEXT("/track-editor.js"),TEXT("/rehearsal.js"),TEXT("/rehearsal.css"),
            TEXT("/ue-link.js"),TEXT("/vendor/icons.js"),TEXT("/vendor/three-controls.min.js"),TEXT("/presets/task-0.jpg"),TEXT("/presets/task-1.jpg"),TEXT("/presets/task-2.jpg"),TEXT("/presets/task-3.jpg")};
        if(!StaticPaths.Contains(Path))return false;
        TArray<uint8> Bytes;
        if(!FFileHelper::LoadFileToArray(Bytes,*(StudioRoot/Path.Mid(1))))return Bad(TEXT("Missing Studio resource"));
        const TCHAR* Type=Path.EndsWith(TEXT(".html"))?TEXT("text/html; charset=utf-8"):Path.EndsWith(TEXT(".js"))?TEXT("text/javascript; charset=utf-8"):Path.EndsWith(TEXT(".css"))?TEXT("text/css; charset=utf-8"):TEXT("image/jpeg");
        return Finish(FHttpServerResponse::Create(MoveTemp(Bytes),Type));
    }));
    FHttpServerModule::Get().StartAllListeners();
    UE_LOG(LogTemp,Display,TEXT("SCENARIO_STUDIO_NATIVE_READY http://%s"),*LocalHost);
}
void AScenarioStudioGameMode::EndPlay(const EEndPlayReason::Type Reason)
{
    StudioPointer.Reset();
    if(bBackgroundCap&&GEngine)GEngine->SetMaxFPS(UserFrameLimit);
    if(Router&&Handler.IsValid())Router->UnregisterRequestPreprocessor(Handler);
    Router.Reset();
    Super::EndPlay(Reason);
}
