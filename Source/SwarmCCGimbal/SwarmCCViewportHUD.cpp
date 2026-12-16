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
const FLinearColor Ink(.86f,.94f,.97f,1), Muted(.46f,.63f,.70f,1), Teal(.23f,.80f,.67f,1);
const FLinearColor Amber(1.f,.64f,.15f,1), Rose(1.f,.30f,.37f,1), Border(.20f,.34f,.40f,.60f);
const FLinearColor Base(.005f,.014f,.024f,1), Panel(.006f,.021f,.034f,.89f), Raised(.035f,.095f,.125f,1);
const FLinearColor Ice(.34f,.70f,1.f,1);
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
            if(Action==TEXT("inputHelp")||Action==TEXT("inputClose"))
            {
                if(Scene.bInputHelpOpen==(Action==TEXT("inputClose")))Scene.ToggleInputHelp();
                return true;
            }
            // Never dispatch a stale viewport action through an opening modal.
            if(Scene.bInputHelpOpen)
            {
                if(Action==TEXT("inputDefaults"))Scene.ResetPreferences();
                else if(Action.StartsWith(TEXT("inputStep:")))
                {
                    FString Index,Steps;
                    if(Action.RightChop(10).Split(TEXT(":"),&Index,&Steps))
                        Scene.AdjustPreference(FCString::Atoi(*Index),FCString::Atoi(*Steps));
                }
                return true;
            }
            if(Action.StartsWith(TEXT("input")))return true;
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
                if(Rect.Action==TEXT("zoomIn"))V.Fov=FMath::Max(20.,V.Fov-Scene.InputPrefs.ZoomStep);
                else if(Rect.Action==TEXT("zoomOut"))V.Fov=FMath::Min(100.,V.Fov+Scene.InputPrefs.ZoomStep);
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
    // All coordinates and pointer hit boxes are in the same 1280 x 800 design space.
    const float S=FMath::Max(.1f,FMath::Min(Canvas->ClipX/1280.f,Canvas->ClipY/800.f));
    const float W=Canvas->ClipX/S,H=Canvas->ClipY/S;
    if(!NativeHudFont)
    {
        const FString Fonts=FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir()/TEXT("Slate/Fonts"));
        NativeHudFont=NewObject<UFont>(this,TEXT("SwarmCCChineseHudFont"));
        NativeHudFont->FontCacheType=EFontCacheType::Runtime;
        auto& Typeface=NativeHudFont->GetMutableInternalCompositeFont().DefaultTypeface.Fonts;
        Typeface.Add(FTypefaceEntry(TEXT("Regular"),Fonts/TEXT("DroidSansFallback.ttf"),EFontHinting::Default,EFontLoadingPolicy::LazyLoad));
        if(FPaths::FileExists(Fonts/TEXT("Roboto-Medium.ttf")))
            Typeface.Add(FTypefaceEntry(TEXT("Digits"),Fonts/TEXT("Roboto-Medium.ttf"),EFontHinting::Default,EFontLoadingPolicy::LazyLoad));
    }
    const bool HasDigits=NativeHudFont->GetMutableInternalCompositeFont().DefaultTypeface.Fonts.Num()>1;
    auto Text=[&](const FString& Value,float X,float Y,float Size,const FLinearColor& Color,bool Center=false)
    {
        bool Latin=HasDigits;
        for(int32 I=0;Latin&&I<Value.Len();++I)if(Value[I]>127&&Value[I]!=176&&Value[I]!=0x2013)Latin=false;
        const float Pt=FMath::Max(9.f,FMath::RoundToFloat(FMath::Max(Size,12.f)*S));
        FCanvasTextItem Item(FVector2D(FMath::RoundToFloat(X*S),FMath::RoundToFloat(Y*S)),FText::FromString(Value),
            FSlateFontInfo(NativeHudFont.Get(),Pt,Latin?TEXT("Digits"):TEXT("Regular")),Color);
        Item.bCentreX=Center;
        Canvas->DrawItem(Item);
    };
    auto Rect=[&](float X,float Y,float Width,float Height,const FLinearColor& Color){DrawRect(Color,X*S,Y*S,Width*S,Height*S);};
    auto Line=[&](float X,float Y,float X2,float Y2,const FLinearColor& Color,float Thickness=1)
    {DrawLine(X*S,Y*S,X2*S,Y2*S,Color,FMath::Max(1.f,Thickness*S));};
    auto Plate=[&](float X,float Y,float Width,float Height,const FLinearColor& Color)
    {
        // Opaque and translucent panels use disjoint strips so corners don't darken.
        Rect(X+3,Y,Width-6,1,Color); Rect(X+1,Y+1,Width-2,2,Color);
        Rect(X,Y+3,Width,Height-6,Color);
        Rect(X+1,Y+Height-3,Width-2,2,Color); Rect(X+3,Y+Height-1,Width-6,1,Color);
    };
    auto Area=[&](float X,float Y,float Width,float Height)
    {return FBox2D(FVector2D(X*S,Y*S),FVector2D((X+Width)*S,(Y+Height)*S));};
    auto Box=[&](float X,float Y,float Width,float Height,bool Accent=false)
    {
        Plate(X,Y,Width,Height,Panel);
        if(Accent)Line(X+10,Y+.5f,X+Width-10,Y+.5f,Border);
        PanelRects.Add(Area(X,Y,Width,Height));
    };
    auto Circle=[&](float X,float Y,float Radius,const FLinearColor& Color,float Weight=1.5f)
    {
        FVector2D Prev(X+Radius,Y);
        for(int32 K=1;K<=16;K++)
        {
            float A=K*PI/8.f;
            FVector2D Next(X+Radius*FMath::Cos(A),Y+Radius*FMath::Sin(A));
            Line(Prev.X,Prev.Y,Next.X,Next.Y,Color,Weight);Prev=Next;
        }
    };
    auto Warning=[&](float X,float Y,const FLinearColor& C)
    {
        Line(X,Y-7,X-7,Y+6,C,1.4f);Line(X-7,Y+6,X+7,Y+6,C,1.4f);
        Line(X+7,Y+6,X,Y-7,C,1.4f);Rect(X-1,Y-2,2,3,C);Rect(X-1,Y+2.5f,2,1.6f,C);
    };
    float MX=-1,MY=-1;
    const auto Controller=GetOwningPlayerController();
    const bool HasPointer=Controller&&Controller->GetMousePosition(MX,MY);
    auto Button=[&](const FName& Action,const FString& Label,float X,float Y,float Width,bool Active=false,bool Enabled=true)
    {
        const auto Bounds=Area(X,Y,Width,44);
        bool Hover=Enabled&&HasPointer&&Bounds.IsInsideOrOn(FVector2D(MX,MY));
        Plate(X,Y,Width,44,Active?Teal:Hover?Raised:Enabled?FLinearColor(.017f,.053f,.075f,1):Panel);
        Text(Label,X+Width/2,Y+10,15,Enabled?(Active?Base:Ink):Muted,true);
        PanelRects.Add(Bounds);
        if(Enabled)ControlRects.Add({Bounds,Action});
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
    const bool Quad=Scene->NativeLayout==TEXT("quad");
    const bool Wide=Overview||Scene->Mode==TEXT("free");
    const int32 Count=Scene->SelectedIndices.Num();
    const float Mid=W/2;
    const auto& Prefs=Scene->InputPrefs;
    auto DrawInputHelp=[&]()
    {
        if(!Scene->bInputHelpOpen)return;
        // Use the same bounds for painting and input. Suppress all background
        // controls, including channel selection, even outside the dialog.
        ControlRects.Reset();
        PanelRects.Reset();
        PanelRects.Add(Area(0,0,W,H));
        Rect(0,0,W,H,FLinearColor(.001f,.005f,.010f,.70f));
        const float X=Mid-548,Y=H/2-318,L=X+26,R=X+486;
        Plate(X,Y,1096,636,Base);
        Rect(X+1,Y+1,1094,71,FLinearColor(.012f,.041f,.057f,1));
        Line(X,Y+72,X+1096,Y+72,Border);
        Line(R-26,Y+96,R-26,Y+545,Border);
        Line(X,Y+568,X+1096,Y+568,Border);
        // Draw the slider mark with the same primitives as the view tabs.
        for(int32 I=0;I<3;++I)
        {
            const float RowY=Y+26+10*I;
            Line(L,RowY,L+26,RowY,Teal,1.5f);
            Rect(L+(I==1?16:5),RowY-3,5,6,Teal);
        }
        Text(TEXT("按键与手感"),L+46,Y+16,21,Ink);
        Text(TEXT("三维副屏"),L+220,Y+23,14,Muted);
        Button(TEXT("inputClose"),TEXT("关闭   Esc"),X+938,Y+14,132);

        const bool CameraKeys=Gimbal&&Prefs.bCameraWASD;
        const FString Heading=Quad?TEXT("四路视频"):Gimbal?TEXT("云台视角"):Follow?TEXT("单机跟随"):Overview?TEXT("集群视角"):TEXT("自由观察");
        Text(Heading,L,Y+91,17,Teal);
        Text(Quad?TEXT("仅监看"):FString::Printf(TEXT("UAV %02d"),FCString::Atoi(*V.Id)),L+120,Y+96,13,Ink);
        const bool Unavailable=!Quad&&(SourceHeld||!V.Connected);
        Text(Quad?TEXT("点击画面聚焦，返回三维后再操作。"):
            Unavailable?TEXT("当前通道异常，云台操作暂不可用。"):
            Gimbal?TEXT("轻点微调，按住连续转动，松开即停。"):
            Overview?TEXT("移动键只控制所选单机，不会移动整个群。"):
            Follow?TEXT("切到云台视角即可独立转动镜头。"):
            TEXT("在主屏设置自由相机，移动键仍控制单机。"),
            L,Y+130,13,Unavailable?Amber:Ink);

        auto Shortcut=[&](int32 I,const FString& Keys,const FString& What)
        {
            const float RowY=Y+181+I*53;
            Plate(L,RowY,122,36,Raised);
            Text(Keys,L+61,RowY+7,13,Ink,true);
            Text(What,L+140,RowY+7,13,Ink);
        };
        Shortcut(0,TEXT("W A S D"),CameraKeys?TEXT("云台上、左、下、右"):TEXT("机身向北、西、南、东"));
        Shortcut(1,TEXT("Q  /  E"),TEXT("机身下降 / 上升，松手悬停"));
        Shortcut(2,TEXT("Space"),TEXT("停止当前单机操作"));
        Shortcut(3,TEXT("方向键"),TEXT("云台上下俯仰、左右转向"));
        Shortcut(4,TEXT("左键拖动"),TEXT("转动云台"));
        Shortcut(5,TEXT("+  /  -"),TEXT("拉近 / 拉远，也可用滚轮"));
        Line(L,Y+503,R-52,Y+503,Border);
        Text(Quad?TEXT("四路与聚焦模式下，以上快捷键暂停。"):
            Gimbal?TEXT("切换至其他视角后，WASD 始终移动机身。"):
            TEXT("方向键、拖动与变焦只在云台视角生效。"),
            L,Y+520,12,Muted);

        Text(TEXT("灵敏度"),R,Y+92,16,Ink);
        Text(TEXT("点刻度快速设定，点加减微调"),R+162,Y+97,12,Muted);
        auto InputStep=[](int32 Index,int32 Steps)
        {return FName(*FString::Printf(TEXT("inputStep:%d:%d"),Index,Steps));};
        // Tick marks are clickable presets, not a continuous drag surface.
        auto Setting=[&](int32 Index,const FString& Label,double Value,double Step,
            const TCHAR* Unit,int32 Precision,const TArray<double>& Stops)
        {
            const float RowY=Y+136+Index*51;
            Text(Label,R,RowY+11,13,Ink);
            Button(InputStep(Index,-1),TEXT("-"),R+148,RowY,46,false,Value>Stops[0]+1.e-5);
            Button(InputStep(Index,1),TEXT("+"),R+538,RowY,46,false,Value<Stops.Last()-1.e-5);
            for(int32 I=0;I<Stops.Num();++I)
            {
                const float TickX=R+208+42*I;
                const FBox2D Bounds=Area(TickX,RowY,41,44);
                const bool Hot=HasPointer&&Bounds.IsInsideOrOn(FVector2D(MX,MY));
                const int32 Steps=FMath::RoundToInt((Stops[I]-Value)/Step);
                if(Steps)ControlRects.Add({Bounds,InputStep(Index,Steps)});
                if(Hot)Plate(TickX,RowY,41,44,Raised);
                Text(FString::SanitizeFloat(Stops[I],0),TickX+20,RowY+3,12,Hot?Ink:Steps==0?Teal:Muted,true);
                Rect(TickX+2,RowY+31,37,4,Hot?Ice:Steps<=0?Teal:Raised);
            }
            const FString Amount=Precision==2?FString::Printf(TEXT("%.2f"),Value):
                Precision==1?FString::Printf(TEXT("%.1f"),Value):FString::Printf(TEXT("%.0f"),Value);
            Text(Amount+Unit,R+477,RowY+10,14,Teal,true);
        };
        Setting(0,TEXT("机身平移"),Prefs.MoveSpeed,1,TEXT(" m/s"),0,{1,4,8,12,20});
        Setting(1,TEXT("机身升降"),Prefs.LiftSpeed,1,TEXT(" m/s"),0,{1,3,5,8,10});
        Setting(2,TEXT("长按转动"),Prefs.TurnRate,5,TEXT("°/s"),0,{5,30,60,120,180});
        Setting(3,TEXT("轻点转动"),Prefs.TapDegrees,.5,TEXT("°"),1,{.5,1,2,5,10});
        Setting(4,TEXT("拖动灵敏度"),Prefs.DragScale,.02,TEXT(""),2,{.02,.1,.18,.3,.6});
        Setting(5,TEXT("单次变焦"),Prefs.ZoomStep,1,TEXT("°"),0,{1,3,5,10,20});
        Setting(6,TEXT("长按变焦"),Prefs.ZoomRate,5,TEXT("°/s"),0,{5,15,30,60,90});
        Text(TEXT("云台视角下"),R,Y+509,13,Ink);
        Text(TEXT("WASD"),R+123,Y+509,14,Teal);
        const FName NoChange(TEXT("inputBlock"));
        Button(Prefs.bCameraWASD?InputStep(7,-1):NoChange,TEXT("移动机身"),R+226,Y+499,174,!Prefs.bCameraWASD);
        Button(Prefs.bCameraWASD?NoChange:InputStep(7,1),TEXT("转动镜头"),R+410,Y+499,174,Prefs.bCameraWASD);

        Warning(L+8,Y+602,Amber);
        Text(TEXT("手动移动或调整云台可能中断当前任务。"),L+30,Y+590,13,Amber);
        Text(Scene->bPreferenceSaveFailed?TEXT("保存失败，仍使用原设置"):TEXT("设置自动保存至本机"),R,Y+591,13,Scene->bPreferenceSaveFailed?Rose:Muted);
        Button(TEXT("inputDefaults"),TEXT("恢复默认"),X+938,Y+580,132);
        ControlRects.Add({Area(0,0,W,H),FName(TEXT("inputBlock"))});
    };
    // Keep the viewport controls and the application status on a single stable rail.
    Rect(0,0,W,62,Base);
    Line(0,62,W,62,Border);
    PanelRects.Add(Area(0,0,W,62));
    for(int32 DX:{-1,1})for(int32 DY:{-1,1})
    {
        Circle(34+DX*7,31+DY*7,5.3f,Teal,1.8f);
        Line(34,31,34+DX*7,31+DY*7,Teal,1.8f);
    }
    Text(TEXT("SwarmCC"),58,14,21,Ink);
    Line(198,20,198,42,Border);
    Text(TEXT("三维副屏"),215,20,14,Muted);
    const float TabW=125,TabX=Mid-2*TabW-28;
    auto ViewTab=[&](int32 I,FName Action,const FString& Label,bool Active)
    {
        const float X=TabX+I*TabW,IX=X+22,Y=31;
        const auto Bounds=Area(X,6,TabW,50);
        const bool Over=HasPointer&&Bounds.IsInsideOrOn(FVector2D(MX,MY));
        const auto C=Active?Teal:Over?Ink:Muted;
        if(Active||Over)Plate(X+1,7,TabW-2,48,Active?FLinearColor(.013f,.081f,.089f,1):Raised);
        if(Active)Rect(X+14,59,TabW-28,3,Teal);
        if(I==0)
        {
            for(int32 D:{-1,1}){Line(IX,Y-6,IX+7*D,Y+5,C,1.4f);Circle(IX+7*D,Y+5,2.2f,C);}
            Circle(IX,Y-6,2.6f,C);
        }
        else if(I==1)
        {
            Circle(IX,Y,6,C);Rect(IX-1.6f,Y-1.6f,3.2f,3.2f,C);
            for(int32 D:{-1,1}){Line(IX+D*6,Y,IX+D*10,Y,C);Line(IX,Y+D*6,IX,Y+D*10,C);}
        }
        else if(I==2)
        {
            Circle(IX,Y+1,4.5f,C);Line(IX-9,Y-6,IX+9,Y-6,C,1.5f);
            Line(IX-9,Y+8,IX+9,Y+8,C,1.5f);
            for(int32 D:{-1,1})Line(IX+D*9,Y-6,IX+D*9,Y+8,C,1.5f);
            Rect(IX-4,Y-9,8,3,C);
        }
        else for(int32 DX:{-1,1})for(int32 DY:{-1,1})Rect(IX+DX*5-3.5f,Y+DY*5-3.5f,7,7,C);
        Text(Label,X+76,20,14,C,true);
        PanelRects.Add(Bounds);ControlRects.Add({Bounds,Action});
    };
    ViewTab(0,TEXT("overview"),TEXT("集群视角"),Overview&&!Quad);
    ViewTab(1,TEXT("follow"),TEXT("单机跟随"),Follow&&!Quad);
    ViewTab(2,TEXT("gimbal"),TEXT("云台视角"),Gimbal&&!Quad);
    ViewTab(3,TEXT("nativeQuad"),TEXT("四路视频"),Quad);
    for(int32 K=0;K<4;++K)Rect(W-380+K*5,37-4-K*3,3,4+K*3,Teal);
    Text(FString::Printf(TEXT("%d/%d 在线"),Online,Scene->Vehicles.Num()),W-352,20,13,Ink);
    Warning(W-227,31,Affected.IsEmpty()?Muted:Amber);
    Text(FString::Printf(TEXT("%d 条 · %d 架"),Scene->Alerts.Num(),Affected.Num()),W-210,20,13,Affected.IsEmpty()?Muted:Amber);
    Line(W-108,20,W-108,42,Border);
    Text(FDateTime::Now().ToString(TEXT("%H:%M:%S")),W-56,20,13,Muted,true);

    if(Scene->NativeLayout==TEXT("quad"))
    {
        const bool Focused=!Scene->NativeFocusVehicleId.IsEmpty();
        Rect(0,63,W,H-63,Base);
        Text(Focused?TEXT("聚焦观察"):TEXT("四路相机"),22,77,17,Ink);
        Text(TEXT("独立通道    北京时间"),163,83,12,Muted);
        Button(TEXT("inputHelp"),TEXT("F1  按键与手感"),W-452,70,176);
        if(Focused)Button(TEXT("nativeBack"),TEXT("返回四路"),W-264,70,116,true);
        Button(TEXT("nativeSingle"),TEXT("返回三维"),W-138,70,116);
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
            const auto Bounds=Area(X,Y,Width,Height);
            const bool Hover=!Large&&HasPointer&&Bounds.IsInsideOrOn(FVector2D(MX,MY));
            const FLinearColor Accent=Frozen?Rose:Id==V.Id?Teal:Hover?Ice:Border;
            Line(X,Y,X+Width,Y,Accent,2);Line(X,Y+Height,X+Width,Y+Height,Accent);
            Line(X,Y,X,Y+Height,Accent);Line(X+Width,Y,X+Width,Y+Height,Accent);
            Plate(X+10,Y+10,Large?382:342,Large?71:40,Panel);
            Plate(X+20,Y+17,63,26,Accent==Border?Raised:Accent);
            Text(FString::Printf(TEXT("CH %02d"),ChannelIndex),X+51,Y+20,12,Accent==Border?Ink:Base,true);
            Text(TEXT("UAV ")+Id,X+97,Y+17,15,Ink);
            Line(X+189,Y+20,X+189,Y+40,Border);
            Text(Vehicle.Group+TEXT(" / ")+Vehicle.Squad+TEXT(" · RGB"),X+204,Y+19,12,Muted);
            const float StatusX=X+Width-(Frozen?127:94);
            Plate(StatusX,Y+10,Frozen?117:84,40,Panel);
            if(Frozen){Rect(StatusX+14,Y+24,3,12,Rose);Rect(StatusX+20,Y+24,3,12,Rose);}
            else Circle(StatusX+19,Y+30,3,HasFrame?Teal:Muted,3.f);
            Text(Frozen?TEXT("画面冻结"):HasFrame?TEXT("实时"):TEXT("等待"),StatusX+33,Y+19,13,Frozen?Rose:HasFrame?Teal:Muted);
            Plate(X+10,Y+Height-46,Width-20,36,Panel);
            const double Age=HasFrame?FMath::Max(0.,(Now-Frame->CapturedAt)/1000.):0;
            const FString Timestamp=FrameTime(HasFrame?Frame->CapturedAt:0);
            Text(HasFrame?FString::Printf(TEXT("%s%s"),*Timestamp,Frozen?*FString::Printf(TEXT(" · %.0f 秒前"),Age):TEXT("")):TEXT("等待有效画面"),X+24,Y+Height-38,12,Muted);
            const FString Metrics=Vehicle.Connected?FString::Printf(TEXT("%.0f%%  ·  %.0f m AGL  ·  %.1f m/s"),Vehicle.Battery,Vehicle.LastPosition.Z-Scene->Ground(Vehicle.LastPosition.X,Vehicle.LastPosition.Y),Vehicle.Velocity.Size()):TEXT("遥测不可用");
            Text(Metrics,X+Width-258,Y+Height-38,12,Vehicle.Connected?Ink:Rose);
            if(Frozen)
            {
                const float BW=Large?374:300,BH=Large?84:72;
                Rect(X+(Width-BW)/2,Y+(Height-BH)/2,BW,BH,FLinearColor(.13f,.055f,.075f,.90f));
                Text(!Vehicle.Connected?(HasFrame?TEXT("链路中断 · 保留最后视频帧"):TEXT("链路中断")):(HasFrame?TEXT("视频源冻结 · 保留最后视频帧"):TEXT("视频源冻结")),X+Width/2,Y+(Height-BH)/2+12,Large?18:15,Rose,true);
                Text(HasFrame?TEXT("等待恢复 · 此画面不代表当前状态"):TEXT("该源没有可用末帧"),X+Width/2,Y+(Height-BH)/2+43,12,Muted,true);
            }
            if(Large)
            {
                const float CX=X+Width/2,CY=Y+Height/2;
                if(!Frozen&&HasFrame){Line(CX-18,CY,CX-7,CY,Muted);Line(CX+7,CY,CX+18,CY,Muted);Line(CX,CY-18,CX,CY-7,Muted);Line(CX,CY+7,CX,CY+18,Muted);}
                Text(Frozen?(HasFrame?FString::Printf(TEXT("末帧云台 %.0f° / %.0f°   FOV %.0f°"),Frame->CaptureYaw,Frame->CapturePitch,Frame->CaptureFov):TEXT("末帧相机参数不可用")):FString::Printf(TEXT("云台 %.0f° / %.0f°   FOV %.0f°"),Vehicle.GimbalYaw,Vehicle.GimbalPitch,Vehicle.Fov),X+23,Y+52,12,Muted);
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
        Text(TEXT("本地仿真"),W-104,H-24,11,Teal);
        DrawInputHelp();
        return;
    }

    // The observation hierarchy belongs to the confirmed UE selection.
    // Unsubmitted map selections must not change the native view.
    const bool OneGroup=Groups.Num()==1;
    const bool SquadView=OneGroup&&Count>6&&Count<=24;
    const bool MemberView=Count<=6;
    FString Title;
    if(Follow||Gimbal)Title=FString::Printf(TEXT("UAV %02d    %s"),FCString::Atoi(*V.Id),Gimbal?TEXT("RGB 云台"):TEXT("单机跟随"));
    else if(!Overview)Title=TEXT("自由观察");
    else if(Count==1)Title=TEXT("UAV ")+V.Id+TEXT("    位置概览");
    else if(Count==Scene->Vehicles.Num())Title=TEXT("联合巡检");
    else if(OneGroup)
    {
        const auto& First=Scene->Vehicles[Scene->SelectedIndices[0]];
        const bool OneSquad=!Scene->SelectedIndices.ContainsByPredicate([&](int32 I){return Scene->Vehicles[I].Squad!=First.Squad;});
        Title=(OneSquad?First.Squad+TEXT(" 分队"):First.Group+TEXT(" 任务群"))+TEXT("    ")+GroupName(First.Group);
    }
    else Title=TEXT("多群观察");
    const FString Context=Wide?
        FString::Printf(TEXT("%d 架   /   %d 任务群   /   %s"),Count,Groups.Num(),MemberView?TEXT("单机标注"):SquadView?TEXT("分队标注"):TEXT("任务群标注")):
        V.Squad+TEXT(" 分队    ")+GroupName(V.Group)+TEXT("    ")+FlightName(V);
    Box(22,83,322,79);
    Rect(22,91,3,63,Teal);
    Text(Title,38,93,18,Ink);
    Text(Context,38,128,12,Muted);

    // The compass runs over a low contrast strip and moves continuously with the camera.
    const bool MissingFrame=SourceHeld&&(!SelectedFrame||SelectedFrame->CapturedAt<=0);
    double Bearing=FMath::Fmod(90.-Scene->ViewCamera->GetComponentRotation().Yaw+360.,360.);
    if(SourceHeld&&!MissingFrame)Bearing=SelectedFrame->CaptureBearing;
    Plate(Mid-174,83,348,55,FLinearColor(.004f,.012f,.022f,.68f));
    if(!MissingFrame)
    {
        const int32 Nearest=FMath::RoundToInt(Bearing/5.);
        for(int32 Step=Nearest-10;Step<=Nearest+10;Step++)
        {
            const float X=Mid+float(Step*5-Bearing)*3.1f;
            if(FMath::Abs(X-Mid)<41||FMath::Abs(X-Mid)>155)continue;
            const bool Major=Step%3==0;
            Line(X,129,X,Major?116:123,Major?Ink:Muted);
            if(Major)
            {
                const int32 Degree=(Step*5+360)%360;
                const FString T=Degree==0?TEXT("N"):Degree==90?TEXT("E"):Degree==180?TEXT("S"):Degree==270?TEXT("W"):FString::Printf(TEXT("%03d"),Degree);
                Text(T,X,93,12,Degree%90==0?Teal:Ink,true);
            }
        }
    }
    Text(MissingFrame?TEXT("—"):FString::Printf(TEXT("%03d°"),FMath::RoundToInt(Bearing)%360),Mid,92,19,Teal,true);
    Line(Mid-5,130,Mid,125,Teal,2);Line(Mid,125,Mid+5,130,Teal,2);

    // Unacknowledged alerts and affected aircraft are different quantities.
    const FSwarmAlert* FocusAlert=nullptr;
    int32 FocusCount=0;
    for(const auto& A:Scene->Alerts)
    {
        const bool InView=Wide?Scene->SelectedIndices.Contains(Scene->FindVehicle(A.VehicleId)):A.VehicleId==V.Id;
        if(!InView)continue;
        ++FocusCount;
        if(!FocusAlert||((FocusAlert->Acknowledged!=A.Acknowledged)?!A.Acknowledged:A.Priority>FocusAlert->Priority))FocusAlert=&A;
    }
    if(FocusAlert||SourceHeld)
    {
        const auto C=SourceHeld||(FocusAlert&&FocusAlert->Severity==TEXT("P1"))?Rose:Amber;
        const float X=W-376;
        Box(X,83,354,79);
        Rect(X,91,3,63,C);
        Warning(X+22,106,C);
        if(SourceHeld)
        {
            Text(TEXT("UAV ")+V.Id+(!V.Connected?TEXT("   链路中断"):TEXT("   视频冻结")),X+40,94,15,C);
            Text(MissingFrame?TEXT("尚无有效画面"):FString::Printf(TEXT("保留末帧  %s    %.0f 秒前"),*FrameTime(SelectedFrame->CapturedAt),FMath::Max(0.,(Now-SelectedFrame->CapturedAt)/1000.)),X+17,128,12,Muted);
        }
        else
        {
            Text(FocusAlert->Severity+TEXT("   UAV ")+FocusAlert->VehicleId,X+40,93,14,C);
            Text(FString::Printf(TEXT("%s %d 条  /  全群待收悉 %d"),Wide?TEXT("范围"):TEXT("本机"),FocusCount,Unack),X+157,96,12,Muted);
            Text(FocusAlert->Message.Replace(TEXT("（演示故障）"),TEXT(" · 模拟")),X+17,127,12,Ink);
            Text(FocusAlert->Acknowledged?TEXT("已收悉"):TEXT("待收悉"),X+288,127,12,FocusAlert->Acknowledged?Muted:C);
        }
    }
    // Place compact, grounded labels next to their projections. Try both sides
    // and both heights before omitting a label. Keep the underlying dot visible.
    TArray<FBox2D> LabelBounds;
    // Keep the mission name and its revision/status on separate lines. The
    // command summary is always present when the bridge provides it.
    TArray<FString> TaskLines;
    for(const FString& Row:Scene->CoreTaskHudLines())
    {
        const int32 VersionPos=Row.Find(TEXT(" · V"),ESearchCase::CaseSensitive,ESearchDir::FromEnd);
        if(Row.StartsWith(TEXT("任务 "))&&VersionPos!=INDEX_NONE)
        {
            const FString Name=Row.Left(VersionPos);
            TaskLines.Add(Name.Len()>18?Name.Left(17)+TEXT("…"):Name);
            TaskLines.Add(Row.Mid(VersionPos+3));
        }
        else TaskLines.Add(Row);
    }
    int32 Drafts=0,Applied=0;
    const TSharedPtr<FJsonObject>* Latest=nullptr;
    double LatestAt=-1;
    TSet<FString> ScopeIds;
    for(int32 I:Scene->SelectedIndices)ScopeIds.Add(Scene->Vehicles[I].Id);
    for(const auto& Entry:Scene->Plans)
    {
        const auto& Members=Entry.Value->GetArrayField(TEXT("vehicleIds"));
        if(!Members.ContainsByPredicate([&](const auto& Id){return ScopeIds.Contains(Id->AsString());}))continue;
        if(Entry.Value->GetStringField(TEXT("phase"))==TEXT("draft"))++Drafts;else ++Applied;
        const double At=Entry.Value->GetNumberField(TEXT("updatedAt"));
        if(At>LatestAt){LatestAt=At;Latest=&Entry.Value;}
    }
    const float Bottom=H-123;
    const float StackX=W-(Gimbal?474.f:390.f);
    float StackY=Bottom;
    if(Latest)StackY-=100;
    if(!TaskLines.IsEmpty())StackY-=58+24*TaskLines.Num();
    if(StackY<Bottom)LabelBounds.Add(FBox2D(FVector2D(StackX-12,StackY),FVector2D(W,Bottom)));
    auto ProjectLabel=[&](const FVector& Position,const FString& Key,const FString& Label,const FLinearColor& C,int32 Concern,bool Lost)
    {
        FVector2D Screen;
        if(!Controller||!Controller->ProjectWorldLocationToScreen(Position*100.,Screen))return;
        const float X=Screen.X/S,Y=Screen.Y/S;
        if(X<12||X>W-12||Y<171||Y>Bottom-12)return;
        const bool Small=Label.IsEmpty();
        const float Width=(Small?(Lost?116.f:84.f):Key.Len()>1?(Follow?145.f:178.f):184.f)+(Concern>0?53.f:0.f);
        const auto Accent=Lost?Rose:C;
        const auto Hit=Area(X-6,Y-6,12,12);
        if(PanelRects.ContainsByPredicate([&](const FBox2D& B){return B.Intersect(Hit);}))return;
        Circle(X,Y,6.5f,Base,3);Circle(X,Y,6.5f,Accent,1.6f);Rect(X-2,Y-2,4,4,Accent);
        for(int32 Side:{1,-1})for(int32 Vertical:{-1,1})
        {
            const float Left=Side==1?X+10:X-Width-10,Top=Vertical==-1?Y-48:Y+12;
            if(Left<12||Left+Width>W-12||Top<168||Top+37>Bottom-6)continue;
            const FBox2D Bounds(FVector2D(Left-3,Top-3),FVector2D(Left+Width+3,Top+39));
            if(LabelBounds.ContainsByPredicate([&](const FBox2D& B){return B.Intersect(Bounds);}))continue;
            LabelBounds.Add(Bounds);
            Line(X+Side*5,Y+Vertical*5,X+Side*15,Y+Vertical*15,Accent,1.5f);
            Plate(Left,Top,Width,36,Panel);
            if(Small)Text(Key,Left+Width/2,Top+7,13,Accent,true);
            else
            {
                const float KeyW=Key.Len()==1?30:49;
                Plate(Left+5,Top+5,KeyW,26,Accent);
                Text(Key,Left+5+KeyW/2,Top+7,13,Base,true);
                Text(Label,Left+KeyW+15,Top+7,13,Ink);
            }
            if(Concern>0)
            {
                const auto Status=Lost?Rose:Amber;
                Line(Left+Width-57,Top+8,Left+Width-57,Top+28,Border);
                Warning(Left+Width-42,Top+18,Status);
                Text(FString::FromInt(Concern),Left+Width-25,Top+7,13,Status);
            }
            return;
        }
    };
    if(Wide)
    {
        if(MemberView)
        {
            for(const int32 I:Scene->SelectedIndices)
            {
                const auto& Member=Scene->Vehicles[I];
                const FString Name=Member.Connected?TEXT("UAV ")+Member.Id:Member.Id+TEXT(" 末次位置");
                ProjectLabel(Member.LastPosition,Name,FString(),Affected.Contains(Member.Id)?Amber:Teal,0,!Member.Connected);
            }
        }
        else
        {
            TArray<FString> Keys;
            for(int32 I:Scene->SelectedIndices)Keys.AddUnique(SquadView?Scene->Vehicles[I].Squad:Scene->Vehicles[I].Group);
            Keys.Sort();
            for(const auto& Key:Keys)
            {
                FVector Anchor=FVector::ZeroVector,Last=FVector::ZeroVector;
                int32 Members=0,Live=0,Concern=0;
                for(int32 I:Scene->SelectedIndices)
                {
                    const auto& Member=Scene->Vehicles[I];
                    if((SquadView?Member.Squad:Member.Group)!=Key)continue;
                    Last+=Member.LastPosition;++Members;
                    if(Member.Connected){Anchor+=Member.LastPosition;++Live;}
                    if(Affected.Contains(Member.Id))++Concern;
                }
                if(!Members)continue;
                const auto Color=Key.StartsWith(TEXT("A"))||Key.StartsWith(TEXT("C"))?Ice:Teal;
                const FString Name=!Live?TEXT("末次位置"):SquadView?TEXT("分队"):GroupName(Key);
                ProjectLabel(Live?Anchor/Live:Last/Members,Key,Name+FString::Printf(TEXT("   %d 架"),Members),Color,Concern,!Live);
            }
        }
    }
    else if(Follow)
        ProjectLabel(V.LastPosition+FVector(0,0,1.12),V.Squad,V.Connected?TEXT("UAV ")+V.Id:TEXT("末次位置"),Teal,0,!V.Connected);

    if(Gimbal)
    {
        const float CY=H/2;
        if(!SourceHeld)
        {
            for(int32 DX:{-1,1})for(int32 DY:{-1,1})
            {
                Line(Mid+DX*22,CY+DY*22,Mid+DX*13,CY+DY*22,Ink,1.5f);
                Line(Mid+DX*22,CY+DY*22,Mid+DX*22,CY+DY*13,Ink,1.5f);
            }
            Rect(Mid-1,CY-1,2,2,Ink);
        }
        else
        {
            Box(Mid-146,CY-25,292,50);
            Text(MissingFrame?TEXT("暂无画面，等待恢复"):TEXT("画面已冻结，仅供回看"),Mid,CY-13,16,Rose,true);
        }
        const float Rail=W-90;
        Box(Rail,CY-120,68,240);
        Text(TEXT("视场角"),Rail+34,CY-110,12,Muted,true);
        Button(TEXT("zoomIn"),TEXT("+"),Rail+6,CY-80,56,false,!SourceHeld);
        Text(MissingFrame?TEXT("—"):FString::Printf(TEXT("%.0f°"),DisplayFov),Rail+34,CY-29,16,Ink,true);
        Button(TEXT("zoomOut"),TEXT("-"),Rail+6,CY+4,56,false,!SourceHeld);
        Line(Rail+10,CY+57,Rail+58,CY+57,Border);
        Button(TEXT("reset"),TEXT("复位"),Rail+6,CY+67,56,false,!SourceHeld);
        Box(22,CY-84,100,168);
        Text(TEXT("俯仰"),72,CY-71,12,Muted,true);
        Text(SourceHeld?TEXT("—"):FString::Printf(TEXT("%.0f°"),V.GimbalPitch),72,CY-46,19,Teal,true);
        Line(37,CY,107,CY,Border);
        Text(TEXT("相对航向"),72,CY+12,12,Muted,true);
        Text(SourceHeld?TEXT("—"):FString::Printf(TEXT("%.0f°"),V.GimbalYaw),72,CY+36,18,Ink,true);
    }

    // Scope values below never use telemetry from disconnected members.
    double Low=DBL_MAX,High=-DBL_MAX;
    int32 InScopeOnline=0,InScopeAffected=0;
    for(int32 I:Scene->SelectedIndices)
    {
        const auto& Member=Scene->Vehicles[I];
        if(Affected.Contains(Member.Id))++InScopeAffected;
        if(!Member.Connected)continue;
        const double Agl=Member.LastPosition.Z-Scene->Ground(Member.LastPosition.X,Member.LastPosition.Y);
        Low=FMath::Min(Low,Agl);High=FMath::Max(High,Agl);++InScopeOnline;
    }
    const float MetricsW=656;
    Box(22,Bottom,MetricsW,98);
    auto Metric=[&](int32 Column,const FString& Label,const FString& Value,FLinearColor C,bool Compact=false)
    {
        constexpr float ColumnX[]={40,200,370,536};
        const float X=ColumnX[Column];
        if(Column>0)Line(X-17,Bottom+20,X-17,Bottom+77,Border);
        const float IX=X+9,IY=Bottom+26;
        if(Column==0&&Wide)
        {
            for(int32 DX:{-1,1})for(int32 DY:{-1,1})
            {
                Circle(IX+DX*5,IY+DY*5,3,Ice,1.3f);
                Line(IX,IY,IX+DX*5,IY+DY*5,Ice,1.3f);
            }
        }
        else if(Column==0)
        {
            for(int32 D:{-1,1})
            {
                Line(IX-9,IY+5*D,IX+7,IY+5*D,C,1.4f);
                Line(IX-1+8*D,IY-5,IX-1+8*D,IY+5,C,1.4f);
            }
            Rect(IX+8,IY-2,2,4,C);
            if(TelemetryValid)Rect(IX-7,IY-3,12.f*FMath::Clamp(float(V.Battery/100.),0.f,1.f),6,C);
        }
        else if(Column==1&&Wide)
            for(int32 K=0;K<4;++K)Rect(IX-9+K*5,IY+3-K*3,3,4+K*3,C);
        else if((Column==1&&!Wide)||(Column==2&&Wide))
        {
            Line(IX-8,IY+7,IX+8,IY+7,Ice,1.4f);Line(IX,IY+4,IX,IY-7,Ice,1.5f);
            for(int32 D:{-1,1})Line(IX,IY-7,IX+D*5,IY-2,Ice,1.6f);
        }
        else if(Column==2)
        {
            Circle(IX,IY,8,Ice);Line(IX,IY,IX+4,IY-5,Ice,1.8f);Rect(IX-1,IY-1,2,2,Ice);
        }
        else if(Wide)Warning(IX,IY,C);
        else
        {
            Circle(IX,IY,6,C);
            for(int32 D:{-1,1}){Line(IX+5*D,IY,IX+9*D,IY,C);Line(IX,IY+5*D,IX,IY+9*D,C);}
        }
        Text(Label,X+26,Bottom+15,12,Muted);
        Text(Value,X,Bottom+(Compact?46:40),Compact?17:23,C);
    };
    if(Wide)
    {
        Metric(0,TEXT("观察数量 / 架"),FString::FromInt(Count),Ink);
        Metric(1,TEXT("范围在线 / 架"),FString::FromInt(InScopeOnline),Teal);
        Metric(2,TEXT("对地高度 / m"),InScopeOnline?FString::Printf(TEXT("%.0f–%.0f"),Low,High):TEXT("—"),Ink);
        Metric(3,TEXT("受影响 / 架"),FString::FromInt(InScopeAffected),InScopeAffected?Amber:Teal);
    }
    else
    {
        Metric(0,TEXT("电量 / %"),TelemetryValid?FString::Printf(TEXT("%.0f"),V.Battery):TEXT("—"),!TelemetryValid?Muted:V.Battery<30?Amber:Teal);
        Metric(1,TEXT("对地高度 / m"),TelemetryValid?FString::Printf(TEXT("%.1f"),V.LastPosition.Z-Scene->Ground(V.LastPosition.X,V.LastPosition.Y)):TEXT("—"),Ink);
        Metric(2,TEXT("速度 / m/s"),TelemetryValid?FString::Printf(TEXT("%.1f"),V.Velocity.Size()):TEXT("—"),Ink);
        Metric(3,Gimbal?(SourceHeld?TEXT("末帧视场角"):TEXT("视场角")):TEXT("飞行状态"),
            Gimbal?(MissingFrame?FString(TEXT("—")):FString::Printf(TEXT("%.0f°"),DisplayFov)):FlightName(V),TelemetryValid?Teal:Rose,!Gimbal);
    }
    const float HelpX=W-480;
    Box(HelpX,Bottom,458,98);
    const auto HelpBounds=Area(HelpX,Bottom,458,98);
    ControlRects.Add({HelpBounds,FName(TEXT("inputHelp"))});
    const bool HelpHover=HasPointer&&HelpBounds.IsInsideOrOn(FVector2D(MX,MY));
    Plate(HelpX+169,Bottom+6,162,32,HelpHover?Teal:Raised);
    Text(TEXT("F1  按键与手感"),HelpX+250,Bottom+11,13,HelpHover?Base:Teal,true);
    const FLinearColor StateColor=Scene->Running?Teal:Amber;
    Circle(HelpX+21,Bottom+24,4,StateColor,3);
    Text(Scene->Running?TEXT("本地仿真运行中"):TEXT("本地仿真已暂停"),HelpX+36,Bottom+12,13,StateColor);
    Text(FString::Printf(TEXT("%.1f FPS"),Scene->NativeFrameMs>0?1000./Scene->NativeFrameMs:0),W-114,Bottom+12,13,Muted);
    Text(Gimbal?(SourceHeld?TEXT("画面恢复后可调整云台"):TEXT("方向键或拖动转云台    + / - 或滚轮变焦")):
        Scene->Mode==TEXT("free")?TEXT("自由视角由主屏设置"):TEXT("主屏选择观察对象    选择不会下发指令"),HelpX+17,Bottom+40,12,Ink);
    Text(Gimbal&&Prefs.bCameraWASD?TEXT("WASD 转镜头    Q 降 E 升    空格停止"):
        TEXT("WASD 移动    Q 降 E 升    松手悬停    空格停止"),HelpX+17,Bottom+66,12,Muted);

    if(Latest)
    {
        const auto& Plan=*Latest;
        const auto& Points=Plan->GetArrayField(TEXT("points"));
        const auto& Polygon=Plan->GetArrayField(TEXT("polygon"));
        const bool Draft=Plan->GetStringField(TEXT("phase"))==TEXT("draft");
        const auto Accent=Draft?Amber:Teal;
        const float X=StackX,Y=Bottom-100;
        Box(X,Y,368,90);
        Text(Draft?TEXT("草稿预览"):TEXT("生效方案"),X+16,Y+11,14,Accent);
        Text(FString::Printf(TEXT("%d 航点     %d 个区域顶点"),Points.Num(),Polygon.Num()),X+149,Y+13,12,Ink);
        Line(X+16,Y+47,X+352,Y+47,Border);
        Line(X+16,Y+68,X+42,Y+68,Teal,2);
        Text(FString::Printf(TEXT("生效 %d"),Applied),X+50,Y+57,12,Ink);
        for(int32 J=0;J<3;++J)Line(X+150+J*10,Y+68,X+156+J*10,Y+68,Amber,2);
        Text(FString::Printf(TEXT("未应用草稿 %d"),Drafts),X+186,Y+57,12,Ink);
        if(!Gimbal)
        {
            for(int32 I=0;I<Points.Num()&&I<8;++I)
            {
                const auto P=Points[I]->AsObject();
                const FVector World=Scene->MapPoint(P->GetNumberField(TEXT("mapX")),P->GetNumberField(TEXT("mapY")),P->GetNumberField(TEXT("aglM")))/100.;
                ProjectLabel(World,FString::Printf(TEXT("%02d"),I+1),FString::Printf(TEXT("%.0f m AGL"),P->GetNumberField(TEXT("aglM"))),Accent,0,false);
            }
        }
    }
    if(!TaskLines.IsEmpty())
    {
        const float X=StackX,BH=48+24*TaskLines.Num();
        Box(X,StackY,368,BH,true);Text(TEXT("任务进度"),X+16,StackY+10,13,Teal);
        for(int32 I=0;I<TaskLines.Num();I++)
        {
            const FString& T=TaskLines[I];
            Text(T,X+16,StackY+38+I*24,12,Ink);
        }
    }
    if(!Scene->TerrainReady){Box(Mid-220,H/2-35,440,70);Text(TEXT("地形加载失败，请查看主屏连接诊断"),Mid,H/2-10,17,Rose,true);}
    DrawInputHelp();
}
