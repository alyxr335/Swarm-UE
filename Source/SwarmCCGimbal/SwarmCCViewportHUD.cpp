#include "SwarmCCScene.h"
#include "Engine/Canvas.h"
#include "Engine/Font.h"
#include "Engine/TextureRenderTarget2D.h"
#include "TextureResource.h"
#include "EngineUtils.h"
#include "CanvasItem.h"
#include "Camera/CameraComponent.h"
#include "GameFramework/PlayerController.h"
#include "Fonts/SlateFontInfo.h"
#include "Fonts/CompositeFont.h"
#include "Misc/Paths.h"
#include "Misc/DateTime.h"

namespace
{
const FLinearColor Ink(.88f,.95f,.97f,1), Muted(.57f,.72f,.77f,1), Teal(.44f,.85f,.78f,1);
const FLinearColor Amber(.99f,.76f,.32f,1), Rose(1.f,.55f,.62f,1), Border(.29f,.46f,.52f,.65f);
const FLinearColor Panel(.025f,.075f,.10f,.87f);
FString GroupName(const FString& Group)
{
    if(Group==TEXT("A"))return TEXT("地形巡检");if(Group==TEXT("B"))return TEXT("通信保障");
    if(Group==TEXT("C"))return TEXT("通道巡检");return TEXT("区域复核");
}
FString FlightName(const FSwarmVehicle& V)
{
    if(!V.Connected)return TEXT("链路中断");if(V.FlightState==TEXT("manual"))return TEXT("手动操控");
    if(V.TaskStatus==TEXT("paused"))return TEXT("任务暂停");if(V.TaskStatus==TEXT("executing"))return V.FlightState==TEXT("returnHome")?TEXT("返航中"):TEXT("航线执行");
    if(V.TaskStatus==TEXT("completed"))return TEXT("完成 / 悬停");return TEXT("保持悬停");
}
}

bool ASwarmCCViewportHUD::IsPointerOverPanel(const FVector2D& Position) const
{
    for(const auto& Rect:PanelRects)if(Rect.IsInsideOrOn(Position))return true;
    return false;
}

bool ASwarmCCViewportHUD::HandlePointerPress(const FVector2D& Position)
{
    for(const auto& Rect:ControlRects)
    {
        if(!Rect.Bounds.IsInsideOrOn(Position))continue;
        for(TActorIterator<ASwarmCCScene> It(GetWorld());It;++It)
        {
            auto& Scene=**It;
            if(!Scene.Vehicles.IsValidIndex(Scene.Selected))return true;
            const FString Action=Rect.Action.ToString();
            if(Action==TEXT("nativeQuad")){Scene.NativeLayout=TEXT("quad");Scene.NativeFocusVehicleId.Reset();if(Scene.ManualControl.Owner==TEXT("native"))Scene.ReleaseManual();return true;}
            if(Action==TEXT("nativeBack")){Scene.NativeFocusVehicleId.Reset();return true;}
            if(Action==TEXT("nativeSingle")){Scene.NativeLayout=TEXT("single");Scene.NativeFocusVehicleId.Reset();return true;}
            if(Action.StartsWith(TEXT("nativeFocus:"))){Scene.SetNativeFocus(Action.RightChop(12));return true;}
            auto& V=Scene.Vehicles[Scene.Selected];
            if(Rect.Action==TEXT("overview")||Rect.Action==TEXT("follow")||Rect.Action==TEXT("gimbal")||Rect.Action==TEXT("free"))
            {Scene.NativeLayout=TEXT("single");Scene.NativeFocusVehicleId.Reset();Scene.Mode=Rect.Action.ToString();Scene.InvalidatePrimary();}
            else if(V.Connected&&!V.VideoFrozen)
            {
                if(Rect.Action==TEXT("zoomIn")||Rect.Action==TEXT("zoomOut")||Rect.Action==TEXT("reset"))
                    Scene.InterruptMissionsFor({Scene.Selected},TEXT("原生云台控制覆盖，任务链已停止"));
                if(Rect.Action==TEXT("zoomIn"))V.Fov=FMath::Max(20.,V.Fov-5);
                else if(Rect.Action==TEXT("zoomOut"))V.Fov=FMath::Min(100.,V.Fov+5);
                else if(Rect.Action==TEXT("reset")){V.GimbalYaw=0;V.GimbalPitch=-35;V.Fov=70;}
            }
            return true;
        }
        return true;
    }
    return false;
}

void ASwarmCCViewportHUD::DrawHUD()
{
    Super::DrawHUD();ControlRects.Reset();PanelRects.Reset();if(!Canvas)return;
    ASwarmCCScene* Scene=nullptr;for(TActorIterator<ASwarmCCScene> It(GetWorld());It;++It){Scene=*It;break;}
    if(!Scene||!Scene->Vehicles.IsValidIndex(Scene->Selected))return;
    const auto& V=Scene->Vehicles[Scene->Selected];
    // All layout uses one reference scale. Font sizes remain consistent across view modes.
    const float S=FMath::Max(.5f,FMath::Min(Canvas->ClipX/1280.f,Canvas->ClipY/800.f));
    const float W=Canvas->ClipX/S,H=Canvas->ClipY/S;
    if(!NativeHudFont)
    {
        const FString FontPath=FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir()/TEXT("Slate/Fonts/DroidSansFallback.ttf"));
        NativeHudFont=NewObject<UFont>(this,TEXT("SwarmCCChineseHudFont"));
        NativeHudFont->FontCacheType=EFontCacheType::Runtime;
        NativeHudFont->GetMutableInternalCompositeFont().DefaultTypeface.Fonts.Add(FTypefaceEntry(TEXT("Regular"),FontPath,EFontHinting::Default,EFontLoadingPolicy::LazyLoad));
        UE_LOG(LogTemp,Display,TEXT("SwarmCC native HUD runtime font: %s"),*FontPath);
    }
    auto Text=[&](const FString& Value,float X,float Y,float Size,const FLinearColor& Color,bool Center=false)
    {
        // 1920×1200 / 10.1-inch terminal: never shrink supporting labels below
        // 18 physical pixels; all view modes use this same standard type scale.
        FCanvasTextItem Item(FVector2D(X*S,Y*S),FText::FromString(Value),FSlateFontInfo(NativeHudFont.Get(),FMath::Max(12.f,Size)*S,TEXT("Regular")),Color);
        Item.bCentreX=Center;Item.EnableShadow(FLinearColor(0,0,0,.20f),FVector2D(0,1));Canvas->DrawItem(Item);
    };
    auto Rect=[&](float X,float Y,float Width,float Height,const FLinearColor& Color){DrawRect(Color,X*S,Y*S,Width*S,Height*S);};
    auto Line=[&](float X,float Y,float X2,float Y2,const FLinearColor& Color,float Thickness=1){DrawLine(X*S,Y*S,X2*S,Y2*S,Color,Thickness*S);};
    auto Box=[&](float X,float Y,float Width,float Height,bool TopAccent=false)
    {
        Rect(X,Y,Width,Height,Panel);Line(X,Y,X+Width,Y,TopAccent?Teal:Border);Line(X,Y+Height,X+Width,Y+Height,Border);
        Line(X,Y,X,Y+Height,Border);Line(X+Width,Y,X+Width,Y+Height,Border);
        PanelRects.Add(FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+Height)*S)));
    };
    auto Button=[&](const FName& Action,const FString& Label,float X,float Y,float Width,bool Active=false,bool Enabled=true)
    {
        Rect(X,Y,Width,44,Active?FLinearColor(.13f,.31f,.34f,.96f):Panel);
        if(Active){Line(X,Y+43,X+Width,Y+43,Teal,2);}
        Text(Label,X+Width/2,Y+10,15,Enabled?(Active?Teal:Ink):Muted,true);
        PanelRects.Add(FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+44)*S)));
        if(Enabled)ControlRects.Add({FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+44)*S)),Action});
    };
    auto NativeImage=[&](int32 Index,float X,float Y,float Width,float Height)
    {
        Rect(X,Y,Width,Height,FLinearColor(.015f,.035f,.045f,1));
        if(!Scene->NativeViews.IsValidIndex(Index)||!Scene->NativeTargets.IsValidIndex(Index)||Scene->NativeViews[Index].CapturedAt<=0)
        {Text(TEXT("无有效末帧 · 等待该源上线"),X+Width/2,Y+Height/2-10,16,Muted,true);return;}
        auto Target=Scene->NativeTargets[Index];
        const float Scale=FMath::Min(Width/Target->SizeX,Height/Target->SizeY);
        const FVector2D Size(Target->SizeX*Scale*S,Target->SizeY*Scale*S);
        const FVector2D Origin((X+(Width-Size.X/S)/2)*S,(Y+(Height-Size.Y/S)/2)*S);
        FCanvasTileItem Tile(Origin,Target->GameThread_GetRenderTargetResource(),Size,FLinearColor::White);
        Tile.BlendMode=SE_BLEND_Opaque;Canvas->DrawItem(Tile);
    };
    auto FrameTime=[&](double At)->FString{return At>0?(FDateTime::FromUnixTimestamp(static_cast<int64>(At/1000.))+FTimespan::FromHours(8)).ToString(TEXT("%H:%M:%S")):FString(TEXT("—"));};
    const double Now=FDateTime::UtcNow().ToUnixTimestamp()*1000.+FDateTime::UtcNow().GetMillisecond();
    int32 Online=0;TSet<FString> Affected,Groups;int32 Unack=0;
    for(const auto& Vehicle:Scene->Vehicles)if(Vehicle.Connected)Online++;
    for(const auto& Alert:Scene->Alerts){Affected.Add(Alert.VehicleId);if(!Alert.Acknowledged)Unack++;}
    for(int32 I:Scene->SelectedIndices)Groups.Add(Scene->Vehicles[I].Group);
    const bool Gimbal=Scene->Mode==TEXT("gimbal"),Overview=Scene->Mode==TEXT("overview"),Follow=Scene->Mode==TEXT("follow");
    const bool SourceHeld=Gimbal&&(!V.Connected||V.VideoFrozen);
    const int32 SelectedFrameIndex=Scene->FindNativeView(V.Id);
    const FSwarmNativeView* SelectedFrame=Scene->NativeViews.IsValidIndex(SelectedFrameIndex)?&Scene->NativeViews[SelectedFrameIndex]:nullptr;
    const double DisplayFov=SourceHeld&&SelectedFrame&&SelectedFrame->CapturedAt>0?SelectedFrame->CaptureFov:Scene->ViewCamera->FieldOfView;
    const bool TelemetryValid=V.Connected;
    if(SourceHeld&&Scene->NativeLayout!=TEXT("quad"))NativeImage(Scene->FindNativeView(V.Id),0,0,W,H);
    Rect(0,0,W,48,FLinearColor(.025f,.065f,.09f,.98f));Line(0,48,W,48,Border);
    Text(TEXT("SwarmCC"),22,10,23,Ink);Line(161,15,161,34,Border);
    Text(TEXT("上屏 · 三维观察"),178,16,13,Muted);
    Text(FString::Printf(TEXT("%d / %d 在线"),Online,Scene->Vehicles.Num()),W-416,16,13,Teal);
    Text(FString::Printf(TEXT("%d 事件 / %d 架"),Scene->Alerts.Num(),Affected.Num()),W-280,16,13,Affected.IsEmpty()?Muted:Amber);
    Text(FDateTime::Now().ToString(TEXT("%H:%M:%S")),W-106,16,13,Muted);
    PanelRects.Add(FBox2D(FVector2D(0,0),FVector2D(Canvas->ClipX,48*S)));

    if(Scene->NativeLayout==TEXT("quad"))
    {
        const bool Focused=!Scene->NativeFocusVehicleId.IsEmpty();
        Rect(0,49,W,H-49,FLinearColor(.015f,.035f,.045f,1));
        Text(Focused?TEXT("多机视频 · 聚焦观察"):TEXT("多机视频 · 四路实时观察"),22,70,20,Ink);
        Text(TEXT("独立相机 / 北京时间 / 主屏控制飞行"),22,97,12,Muted);
        if(Focused)Button(TEXT("nativeBack"),TEXT("返回四路"),W-264,63,116,true);
        Button(TEXT("nativeSingle"),TEXT("返回三维"),W-138,63,116);
        auto Channel=[&](int32 ChannelIndex,float X,float Y,float Width,float Height,bool Large)
        {
            if(!Scene->Cameras.IsValidIndex(ChannelIndex))return;
            const FString Id=Scene->Cameras[ChannelIndex].VehicleId;
            const int32 VI=Scene->FindVehicle(Id),NI=Scene->FindNativeView(Id);
            if(!Scene->Vehicles.IsValidIndex(VI))return;
            const auto& Vehicle=Scene->Vehicles[VI];
            const FSwarmNativeView* Frame=Scene->NativeViews.IsValidIndex(NI)?&Scene->NativeViews[NI]:nullptr;
            const bool Frozen=!Vehicle.Connected||Vehicle.VideoFrozen;
            const bool HasFrame=Frame&&Frame->CapturedAt>0;
            NativeImage(NI,X,Y,Width,Height);
            const FLinearColor Accent=Frozen?Rose:Id==V.Id?Teal:Border;
            Line(X,Y,X+Width,Y,Accent,2);Line(X,Y+Height,X+Width,Y+Height,Accent);
            Line(X,Y,X,Y+Height,Accent);Line(X+Width,Y,X+Width,Y+Height,Accent);
            Rect(X+1,Y+1,Width-2,42,Panel);Rect(X+1,Y+Height-37,Width-2,36,Panel);
            Text(FString::Printf(TEXT("CH %02d / UAV %s"),ChannelIndex,*Id),X+13,Y+10,16,Ink);
            Text(Vehicle.Group+TEXT(" / ")+Vehicle.Squad+TEXT(" · RGB"),X+194,Y+14,11,Muted);
            Text(Frozen?TEXT("Ⅱ 末帧冻结"):TEXT("● 实时"),X+Width-113,Y+12,13,Frozen?Rose:Teal);
            const double Age=HasFrame?FMath::Max(0.,(Now-Frame->CapturedAt)/1000.):0;
            const FString Timestamp=FrameTime(HasFrame?Frame->CapturedAt:0);
            Text(HasFrame?FString::Printf(TEXT("%s%s"),*Timestamp,Frozen?*FString::Printf(TEXT(" · %.0f 秒前"),Age):TEXT("")):TEXT("等待有效画面"),X+13,Y+Height-28,12,Muted);
            const FString Metrics=Vehicle.Connected?FString::Printf(TEXT("%.0f%%  ·  %.0f m AGL  ·  %.1f m/s"),Vehicle.Battery,Vehicle.LastPosition.Z-Scene->Ground(Vehicle.LastPosition.X,Vehicle.LastPosition.Y),Vehicle.Velocity.Size()):TEXT("遥测不可用");
            Text(Metrics,X+Width-248,Y+Height-28,12,Vehicle.Connected?Ink:Rose);
            if(Frozen)
            {
                const float BW=Large?374:300,BH=Large?84:72;
                Rect(X+(Width-BW)/2,Y+(Height-BH)/2,BW,BH,FLinearColor(.13f,.055f,.075f,.90f));
                Text(!Vehicle.Connected?TEXT("链路中断 · 保留最后视频帧"):TEXT("视频源冻结 · 保留最后视频帧"),X+Width/2,Y+(Height-BH)/2+12,Large?18:15,Rose,true);
                Text(HasFrame?TEXT("等待恢复 · 此画面不代表当前状态"):TEXT("该源没有可用末帧"),X+Width/2,Y+(Height-BH)/2+43,12,Muted,true);
            }
            if(Large)
            {
                const float CX=X+Width/2,CY=Y+Height/2;
                if(!Frozen){Line(CX-18,CY,CX-7,CY,Muted);Line(CX+7,CY,CX+18,CY,Muted);Line(CX,CY-18,CX,CY-7,Muted);Line(CX,CY+7,CX,CY+18,Muted);}
                Text(Frozen?(HasFrame?FString::Printf(TEXT("末帧云台 %.0f° / %.0f°   FOV %.0f°"),Frame->CaptureYaw,Frame->CapturePitch,Frame->CaptureFov):TEXT("末帧相机参数不可用")):FString::Printf(TEXT("云台 %.0f° / %.0f°   FOV %.0f°"),Vehicle.GimbalYaw,Vehicle.GimbalPitch,Vehicle.Fov),X+14,Y+54,12,Muted);
            }
            PanelRects.Add(FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+Height)*S)));
            if(!Large)ControlRects.Add({FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+Height)*S)),FName(*(TEXT("nativeFocus:")+Id))});
        };
        if(Focused)
        {for(int32 I=1;I<Scene->Cameras.Num();I++)if(Scene->Cameras[I].VehicleId==Scene->NativeFocusVehicleId)Channel(I,18,126,W-36,H-172,true);}
        else
        {
            const float GW=(W-50)/2,GH=(H-188)/2;
            for(int32 I=1;I<=4;I++)Channel(I,18+((I-1)%2)*(GW+14),126+((I-1)/2)*(GH+14),GW,GH,false);
        }
        Rect(0,H-31,W,31,Panel);
        Text(Focused?TEXT("返回四路保持通道分配 · 云台参数在主屏调整"):TEXT("点击任一画面聚焦 · 单路失联仅冻结本路，其余三路持续更新"),22,H-24,12,Muted);
        Text(TEXT("GPU 实时渲染 · 非图片轮播"),W-217,H-24,11,Teal);
        return;
    }

    Box(22,72,285,100,true);
    Text(Gimbal?TEXT("GIMBAL / RGB"):TEXT("3D SCENE / OBSERVER"),36,84,11,Muted);
    FString Title=Overview?TEXT("联合巡检 · 集群态势"):Follow?FString::Printf(TEXT("UAV %s · 单机跟随"),*V.Id):Gimbal?FString::Printf(TEXT("UAV %s · RGB 云台"),*V.Id):TEXT("自由观察 · 场景巡视");
    Text(Title,36,106,19,Ink);
    Text(Overview?FString::Printf(TEXT("观察 %d 架 / %d 群 · 选择不下发指令"),Scene->SelectedIndices.Num(),Groups.Num()):V.Group+TEXT(" / ")+V.Squad+TEXT(" · ")+FlightName(V),36,143,12,Muted);
    const float ModesX=W-386;
    Button(TEXT("overview"),TEXT("集群视角"),ModesX,72,112,Overview);
    Button(TEXT("follow"),TEXT("单机跟随"),ModesX+114,72,112,Follow);
    Button(TEXT("gimbal"),TEXT("云台视角"),ModesX+228,72,136,Gimbal);
    Button(TEXT("nativeQuad"),TEXT("四路视频"),W-158,124,136);
    if(Scene->Mode==TEXT("free"))Text(TEXT("自由视角由主屏设置"),W-386,133,12,Muted);

    // Compass follows actual UE camera orientation, using geographic north as zero.
    double Bearing=FMath::Fmod(90.-Scene->ViewCamera->GetComponentRotation().Yaw+360.,360.);
    if(SourceHeld&&SelectedFrame&&SelectedFrame->CapturedAt>0)Bearing=SelectedFrame->CaptureBearing;
    const float CompassX=W/2;
    for(int32 Step=-3;Step<=3;Step++)
    {
        const float X=CompassX+Step*35;const double Value=FMath::Fmod(Bearing+Step*15+360.,360.);
        Line(X,91,X,Step==0?111:101,FLinearColor(.76f,.88f,.91f,.7f));
        if(Step!=0)Text(FString::Printf(TEXT("%03.0f"),Value),X,72,10,Muted,true);
    }
    Rect(CompassX-33,114,66,27,Panel);Text(FString::Printf(TEXT("%03.0f°"),Bearing),CompassX,118,15,Teal,true);

    // Only projected anchors are shown: labels never invent aircraft positions.
    TArray<FBox2D> LabelBounds;
    auto ProjectLabel=[&](const FVector& Position,const FString& Label,const FLinearColor& Color,bool Important=false)
    {
        FVector2D Screen;auto PC=GetOwningPlayerController();if(!PC||!PC->ProjectWorldLocationToScreen(Position*100.,Screen))return;
        float X=Screen.X/S,Y=Screen.Y/S;
        if(X<30||X>W-260||Y<195||Y>H-175)return;
        const float Width=Important?244:228;
        FBox2D Bounds(FVector2D(X,Y-42),FVector2D(X+Width,Y-12));
        for(const auto& Existing:LabelBounds)if(Existing.Intersect(Bounds))return;
        LabelBounds.Add(Bounds);
        Line(X,Y-12,X,Y,Color);Rect(X-2,Y-2,4,4,Color);Rect(X,Y-42,Width,30,Panel);Line(X,Y-42,X+Width,Y-42,Color);
        Text(Label,X+9,Y-36,12,Color);
    };
    if(Overview||Scene->Mode==TEXT("free"))
    {
        for(const auto& Group:Groups)
        {
            FVector Center=FVector::ZeroVector;int32 Count=0,Concern=0;
            for(int32 I:Scene->SelectedIndices){const auto& Member=Scene->Vehicles[I];if(Member.Group!=Group)continue;Center+=Member.LastPosition;Count++;if(Affected.Contains(Member.Id))Concern++;}
            if(Count)ProjectLabel(Center/Count,Group+TEXT(" · ")+GroupName(Group)+FString::Printf(TEXT(" / %d 架 · 关注 %d"),Count,Concern),Group==TEXT("A")||Group==TEXT("C")?FLinearColor(.58f,.81f,1):Teal);
        }
    }
    else if(Follow)
        ProjectLabel(V.LastPosition+FVector(0,0,2.5),TEXT("UAV ")+V.Id+TEXT(" / ")+V.Squad+TEXT(" · 当前镜头对象"),Teal,true);

    if(Gimbal)
    {
        const float CX=W/2,CY=H/2,Radius=22,Arm=8;
        for(int32 SignX:{-1,1})for(int32 SignY:{-1,1})
        {Line(CX+SignX*Radius,CY+SignY*Radius,CX+SignX*(Radius-Arm),CY+SignY*Radius,Muted);Line(CX+SignX*Radius,CY+SignY*Radius,CX+SignX*Radius,CY+SignY*(Radius-Arm),Muted);}
        Text(TEXT("RGB"),W-57,208,12,Muted,true);
        Button(TEXT("zoomIn"),TEXT("＋"),W-80,234,58,false,!SourceHeld);
        Box(W-80,279,58,36);Text(FString::Printf(TEXT("%.0f°"),DisplayFov),W-51,287,14,Ink,true);
        Button(TEXT("zoomOut"),TEXT("-"),W-80,318,58,false,!SourceHeld);
        Button(TEXT("reset"),TEXT("复位"),W-80,371,58,false,!SourceHeld);
        Text(TEXT("视场角"),W-51,422,11,Muted,true);
        Box(22,H/2-65,82,130);
        Text(TEXT("云台俯角"),63,H/2-53,11,Muted,true);
        Text(SourceHeld?TEXT("—"):FString::Printf(TEXT("%.0f°"),V.GimbalPitch),63,H/2-29,20,Teal,true);
        Text(TEXT("相对航向"),63,H/2+9,11,Muted,true);
        Text(SourceHeld?TEXT("—"):FString::Printf(TEXT("%.0f°"),V.GimbalYaw),63,H/2+32,16,Ink,true);
    }

    // Contextual telemetry shares a fixed layout in all three primary views.
    const float Bottom=H-130,MetricsW=650,MetricW=MetricsW/4;
    Box(22,Bottom,MetricsW,85);
    double Low=DBL_MAX,High=-DBL_MAX;int32 InScopeOnline=0;
    for(int32 I:Scene->SelectedIndices){const auto& Member=Scene->Vehicles[I];if(!Member.Connected)continue;double Agl=Member.LastPosition.Z-Scene->Ground(Member.LastPosition.X,Member.LastPosition.Y);Low=FMath::Min(Low,Agl);High=FMath::Max(High,Agl);InScopeOnline++;}
    FString Values[4],Labels[4];FLinearColor ValueColors[4]={Ink,Ink,Ink,Teal};
    if(Overview||Scene->Mode==TEXT("free"))
    {
        Values[0]=FString::Printf(TEXT("%d / %d"),Scene->SelectedIndices.Num(),Scene->Vehicles.Num());Labels[0]=TEXT("观察 / 全群 · 架");
        Values[1]=FString::FromInt(Groups.Num());Labels[1]=TEXT("所选任务群");
        Values[2]=InScopeOnline?FString::Printf(TEXT("%.0f–%.0f"),Low,High):TEXT("—");Labels[2]=TEXT("在线成员对地高度 / m");
        Values[3]=FString::Printf(TEXT("%d / %d"),Scene->Alerts.Num(),Affected.Num());Labels[3]=TEXT("全群事件 / 受影响架数");ValueColors[3]=Affected.IsEmpty()?Teal:Amber;
    }
    else
    {
        Values[0]=TelemetryValid?FString::Printf(TEXT("%.0f %%"),V.Battery):TEXT("—");Labels[0]=TEXT("当前电量 · 仿真");ValueColors[0]=!TelemetryValid?Muted:V.Battery<30?Amber:Ink;
        Values[1]=TelemetryValid?FString::Printf(TEXT("%.1f m"),V.LastPosition.Z-Scene->Ground(V.LastPosition.X,V.LastPosition.Y)):TEXT("—");Labels[1]=TEXT("对地高度 AGL");
        Values[2]=TelemetryValid?FString::Printf(TEXT("%.1f m/s"),V.Velocity.Size()):TEXT("—");Labels[2]=TEXT("实时飞行速度");
        Values[3]=Gimbal?FString::Printf(TEXT("%.0f°"),DisplayFov):FlightName(V);Labels[3]=Gimbal?(SourceHeld?TEXT("末帧视场角"):TEXT("相机水平视场角")):TEXT("当前飞行状态");ValueColors[3]=TelemetryValid?Teal:Rose;
    }
    for(int32 I=0;I<4;I++){float X=22+I*MetricW;if(I)Line(X,Bottom+15,X,Bottom+69,Border);Text(Values[I],X+16,Bottom+14,I==3&&!Gimbal&&!Overview?17:23,ValueColors[I]);Text(Labels[I],X+16,Bottom+53,11,Muted);}
    Text(TEXT("UE 本地运动学仿真 · 非实机"),W-288,H-71,12,Muted);
    Text(FString::Printf(TEXT("原生渲染 %.1f fps · %s"),Scene->NativeFrameMs>0?1000./Scene->NativeFrameMs:0,Scene->Running?TEXT("运行中"):TEXT("已暂停")),W-288,H-49,12,Scene->Running?Teal:Amber);
    Rect(0,H-31,W,31,FLinearColor(.025f,.065f,.09f,.93f));
    Text(Gimbal?TEXT("拖动画面转动云台 · 滚轮调视野 · 参数与主屏同步"):TEXT("点击右上切换视角 · 飞行操控与航线编辑请使用下屏"),22,H-24,12,Muted);
    Text(TEXT("WASD 移动 / Q E 升降 / 松手悬停 / 空格停止"),W-388,H-23,11,Muted);

    // Show applicable plan metadata, including a visible draft/applied distinction.
    int32 Drafts=0,Applied=0;const TSharedPtr<FJsonObject>* Latest=nullptr;double LatestAt=-1;
    for(const auto& Entry:Scene->Plans)
    {
        bool Related=false;for(const auto& Id:Entry.Value->GetArrayField(TEXT("vehicleIds")))for(int32 I:Scene->SelectedIndices)if(Id->AsString()==Scene->Vehicles[I].Id){Related=true;break;}
        if(!Related)continue;
        bool Draft=Entry.Value->GetStringField(TEXT("phase"))==TEXT("draft");Draft?Drafts++:Applied++;
        double At=Entry.Value->GetNumberField(TEXT("updatedAt"));if(At>LatestAt){LatestAt=At;Latest=&Entry.Value;}
    }
    if(Latest)
    {
        Box(W-318,H-244,296,91);
        Text(TEXT("空间方案 · 与主屏同一版本"),W-304,H-232,13,Ink);
        Text(FString::Printf(TEXT("已应用 %d   /   未应用草稿 %d"),Applied,Drafts),W-304,H-207,12,Drafts?Amber:Teal);
        Text(TEXT("实线：已应用 · 虚线：草稿"),W-304,H-182,11,Muted);
        if(!Gimbal)
        {
            const auto& Plan=*Latest;const auto& Points=Plan->GetArrayField(TEXT("points"));
            for(int32 I=0;I<Points.Num()&&I<8;I++)
            {auto P=Points[I]->AsObject();FVector World=Scene->MapPoint(P->GetNumberField(TEXT("mapX")),P->GetNumberField(TEXT("mapY")),P->GetNumberField(TEXT("aglM")))/100.;ProjectLabel(World,FString::Printf(TEXT("WP %d · %.0f m AGL"),I+1,P->GetNumberField(TEXT("aglM"))),Plan->GetStringField(TEXT("phase"))==TEXT("draft")?Amber:Teal);}
        }
    }
    // Frozen sources are covered by their retained GPU image, not a held live pose.
    if(SourceHeld)
    {
        const float AlertX=W/2-242;Box(AlertX,181,484,70,true);
        Text(!V.Connected?TEXT("链路中断 · 最后视频帧已冻结"):TEXT("视频源冻结 · 保留最后视频帧"),W/2,191,17,Rose,true);
        const int32 NI=Scene->FindNativeView(V.Id);
        const double At=Scene->NativeViews.IsValidIndex(NI)?Scene->NativeViews[NI].CapturedAt:0;
        Text(At>0?FString::Printf(TEXT("最后帧 %s / %.0f 秒前 · 不代表当前状态"),*FrameTime(At),FMath::Max(0.,(Now-At)/1000.)):TEXT("该源尚无可用末帧 · 等待恢复"),W/2,222,12,Muted,true);
    }
    else
    {
        const FSwarmAlert* FocusAlert=nullptr;int32 FocusCount=0;
        for(const auto& Alert:Scene->Alerts)if(Alert.VehicleId==V.Id){FocusCount++;if(!FocusAlert||Alert.Priority>FocusAlert->Priority)FocusAlert=&Alert;}
        if(FocusAlert&&!Overview)
        {
            Box(W/2-242,181,484,57);
            Text(TEXT("UAV ")+V.Id+TEXT(" · ")+FocusAlert->Message,W/2,190,14,FocusAlert->Severity==TEXT("P1")?Rose:Amber,true);
            Text(FString::Printf(TEXT("当前机 %d 事件 · %s · 其余告警在主屏处理"),FocusCount,FocusAlert->Acknowledged?TEXT("已收悉"):TEXT("待收悉")),W/2,216,11,Muted,true);
        }
    }
    const TArray<FString> TaskLines=Scene->CoreTaskHudLines();
    if(!TaskLines.IsEmpty())
    {
        const float BH=46+24*FMath::Min(TaskLines.Num(),4),Y=Latest?H-254-BH:H-154-BH;
        Box(W-386,Y,364,BH,true);Text(TEXT("主屏协同 · 指令与任务"),W-372,Y+12,13,Teal);
        for(int32 I=0;I<TaskLines.Num()&&I<4;I++)Text(TaskLines[I],W-372,Y+39+I*24,12,Ink);
    }
    if(!Scene->TerrainReady){Box(W/2-220,H/2-35,440,70);Text(TEXT("地形加载失败 · 请查看主屏连接诊断"),W/2,H/2-10,17,Rose,true);}
}
