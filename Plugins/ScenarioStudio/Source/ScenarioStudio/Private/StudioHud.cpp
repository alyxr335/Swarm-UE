#include "ScenarioStudioGameMode.h"

#include "CanvasItem.h"
#include "Camera/PlayerCameraManager.h"
#include "Engine/Canvas.h"
#include "Engine/Font.h"
#include "Engine/World.h"
#include "Fonts/CompositeFont.h"
#include "Fonts/SlateFontInfo.h"
#include "GameFramework/PlayerController.h"
#include "Misc/Paths.h"

namespace ScenarioHudDetail
{
static const TCHAR* ViewLabel(const FString& View)
{
    if (View==TEXT("under")) return TEXT("桥下观察");
    if (View==TEXT("pier")) return TEXT("1 号桥墩");
    if (View==TEXT("top")) return TEXT("垂直俯视");
    if (View==TEXT("focus")) return TEXT("对象特写");
    if (View==TEXT("free")) return TEXT("自由观察");
    return TEXT("全桥透视");
}

static FString ShortTitle(const FString& Name)
{
    FString Title=Name.Left(12);
    Title.ReplaceInline(TEXT("\n"),TEXT(" "));
    Title.ReplaceInline(TEXT("\r"),TEXT(" "));
    Title.ReplaceInline(TEXT("\t"),TEXT(" "));
    Title.TrimStartAndEndInline();
    if (Title.IsEmpty()) return TEXT("场景预览");
    if (Name.Len()>12) Title=Title.Left(11)+TEXT("…");
    return Title;
}
}

void AScenarioStudioHud::DrawHUD()
{
    Super::DrawHUD();
    const AScenarioStudioGameMode* Mode = GetWorld() ? GetWorld()->GetAuthGameMode<AScenarioStudioGameMode>() : nullptr;
    if (!Canvas || !Mode || Mode->bHideHud || Canvas->ClipX<240 || Canvas->ClipY<175) return;
    const FStudioParams& P=Mode->Params;
    const FStudioMission& Mission=Mode->Mission;
    const FStudioTrack* Track=Mission.Find(Mission.Focus);
    const bool Attached=Track&&Mission.IsAttached();
    const bool Onboard=Attached&&Mission.Camera==TEXT("onboard");
    const bool Animate=Track?Mission.bRunning:Mode->bPlaying;
    if (!NativeHudFont)
    {
        const FString FontPath=FPaths::ConvertRelativePathToFull(FPaths::EngineContentDir()/TEXT("Slate/Fonts/DroidSansFallback.ttf"));
        NativeHudFont=NewObject<UFont>(this,TEXT("ScenarioStudioHudFont"));
        NativeHudFont->FontCacheType=EFontCacheType::Runtime;
        NativeHudFont->GetMutableInternalCompositeFont().DefaultTypeface.Fonts.Add(
            FTypefaceEntry(TEXT("Regular"),FontPath,EFontHinting::Default,EFontLoadingPolicy::LazyLoad));
    }

    const float S=FMath::Clamp(FMath::Min(Canvas->ClipX/1280.f,Canvas->ClipY/720.f),.69f,1.75f);
    const float W=Canvas->ClipX/S, H=Canvas->ClipY/S;
    const float Pad=16.f;
    const FLinearColor Ink(.92f,.965f,1.f), Soft(.56f,.73f,.80f), Mint(.22f,.93f,.73f), Gold(1.f,.69f,.20f);
    const FLinearColor Back(.014f,.036f,.053f,.86f), Key(.06f,.123f,.157f,.92f);
    TArray<FBox2D,TInlineAllocator<16>> Occupied;
    auto Rect=[&](float X,float Y,float Width,float Height,FLinearColor Color)
    {
        DrawRect(Color,X*S,Y*S,Width*S,Height*S);
    };
    auto Text=[&](const FString& Value,float X,float Y,float Size,FLinearColor Color,bool bCenter=false)
    {
        FCanvasTextItem Item(FVector2D(X*S,Y*S),FText::FromString(Value),
            FSlateFontInfo(NativeHudFont.Get(),Size*S,TEXT("Regular")),Color);
        Item.bCentreX=bCenter;
        Item.EnableShadow(FLinearColor(0,0,0,.26f),FVector2D(0,1));
        Canvas->DrawItem(Item);
    };
    auto Line=[&](float A,float B,float C,float D,FLinearColor Color,float Thickness)
    {
        DrawLine(A*S,B*S,C*S,D*S,Color,Thickness*S);
    };
    auto Panel=[&](float X,float Y,float Width,float Height)
    {
        Occupied.Emplace(FVector2D(X-4,Y-4),FVector2D(X+Width+4,Y+Height+4));
        Rect(X,Y,Width,Height,Back);
    };

    // Two compact corner cards leave the centre and full horizon readable.
    const bool Draft=Track&&Track->bDraft;
    const FLinearColor Accent=(Mode->bCompare||Draft) ? Gold : Mint;
    Panel(Pad,Pad,272,66);
    Rect(Pad,Pad,3,66,Accent);
    const FString Subject=Track?Track->Id+TEXT("  ·  ")+ScenarioHudDetail::ShortTitle(Track->Name).Left(8):ScenarioHudDetail::ShortTitle(P.Name);
    Text(Subject,Pad+14,Pad+7,14.5f,Ink);
    const TCHAR* View=Attached?(Onboard?TEXT("机载观察"):TEXT("单机跟随")):ScenarioHudDetail::ViewLabel(Mode->ViewName);
    Text(View,Pad+14,Pad+37,11.5f,Soft);
    Rect(Pad+94,Pad+40,1,14,Key);
    const FString RevisionText=Mode->Revision>0 ?
        FString::Printf(TEXT("已应用  V%03d"),Mode->Revision) : FString(TEXT("本地初始场景"));
    Text(Draft ? FString(TEXT("航段草稿  ·  未应用")) : Mode->bCompare ? FString(TEXT("对照中  ·  编辑前")) : RevisionText,Pad+108,Pad+37,11.5f,Accent);
    if (W>=572.f)
    {
        const float X=W-Pad-249.f;
        Panel(X,Pad,249,66);
        const TCHAR* Weather=P.Weather==TEXT("rain") ? TEXT("降雨") : P.Weather==TEXT("overcast") ? TEXT("多云") : TEXT("晴朗");
        const TCHAR* Light=P.bNight ? TEXT("夜间") : P.Light==1 ? TEXT("暮色") : P.Light==2 ? TEXT("强反光") : TEXT("日间");
        Text(FString::Printf(TEXT("%s  ·  %s"),Weather,Light),X+59,Pad+9,12.5f,Ink);
        Text(Animate ? TEXT("动态") : TEXT("静态"),X+222,Pad+10,11.f,Animate ? Mint : Soft,true);
        Text(FString::Printf(TEXT("风速 %.1f m/s   吹向 %03.0f°"),Mode->WindNow(),P.Direction),X+59,Pad+36,11.5f,Soft);
        // This small compass is always north up. Direction is where the wind
        // goes, not a meteorological bearing from which it comes.
        const float CX=X+29.f, CY=Pad+39.f;
        Text(TEXT("N"),CX,Pad+4,10.f,Soft,true);
        for (int32 I=0; I<12; ++I)
        {
            const float Angle=I*.52359878f, U=FMath::Sin(Angle), V=-FMath::Cos(Angle);
            Line(CX+U*16,CY+V*16,CX+U*18,CY+V*18,Soft,1.f);
        }
        if (Mode->WindNow()>0)
        {
            const float A=FMath::DegreesToRadians(float(P.Direction));
            const float U=FMath::Sin(A), V=-FMath::Cos(A);
            Line(CX-U*11,CY-V*11,CX+U*11,CY+V*11,Mint,2.1f);
            for (int32 Side : {-1,1}) Line(CX+U*11,CY+V*11,CX+U*4+Side*V*5,CY+V*4-Side*U*5,Mint,2.1f);
        }
        else Rect(CX-2,CY-2,4,4,Soft);
        if (W>=945 && H>=490 && Mode->bShowClimate)
        {
            const float Left=W-Pad-186, Top=Pad+72;
            Panel(Left,Top,186,143);
            Text(TEXT("环境条件"),Left+12,Top+7,11.5f,Ink);
            Text(TEXT("V  收起"),Left+132,Top+8,10.f,Soft);
            auto Row=[&](int32 I,const TCHAR* Label,FString Value,FLinearColor Color)
            {
                const float Y=Top+33+I*21;
                Text(Label,Left+12,Y,10.5f,Soft);
                Text(Value,Left+95,Y,11.f,Color);
            };
            Row(0,TEXT("水位变化"),FString::Printf(TEXT("%+.2f m"),P.WaterLevel),Mint);
            Row(1,TEXT("跨中净距"),FString::Printf(TEXT("%.2f m"),P.Gap()),Ink);
            Row(2,TEXT("能见度设定"),FString::Printf(TEXT("%.0f m"),P.Visibility),P.Visibility<250?Gold:Ink);
            Row(3,TEXT("降雨强度"),FString::Printf(TEXT("%.0f mm/h"),P.Rain()),Ink);
            Row(4,TEXT("表面湿润"),FString::Printf(TEXT("%.0f %%"),100.*P.WetSurface()),Mint);
        }
    }

    if (H>=405.f)
    {
        const float BarY=H-Pad-40.f;
        const bool bFull=W>=870.f;
        const bool bKeys=W>=412.f;
        if (bKeys)
        {
            Panel(Pad,BarY,bFull?819.f:372.f,40);
            auto Hint=[&](float Offset,const TCHAR* Letter,const TCHAR* Caption)
            {
                Rect(Pad+Offset,BarY+8,24,24,Key);
                Text(Letter,Pad+Offset+12,BarY+10,11.25f,Mint,true);
                Text(Caption,Pad+Offset+32,BarY+10,11.25f,Ink);
            };
            if(Attached)
            {
                Hint(10,TEXT("R"),TEXT("视角复位"));
                Text(Onboard?TEXT("右拖转镜头  捏合调视场"):TEXT("右拖旋转  捏合拉近"),Pad+130,BarY+10,10.5f,Soft);
            }
            else
            {
                Hint(10,TEXT("1"),TEXT("全桥"));
                Hint(92,TEXT("2"),TEXT("俯视"));
                Hint(174,TEXT("3"),TEXT("桥下"));
            }
            if (bFull)
            {
                if(!Attached)Hint(256,TEXT("4"),TEXT("桥墩"));
                Rect(Pad+334,BarY+11,1,18,Key);
                Text(Attached?(Onboard?TEXT("主屏切换观察对象与机位"):TEXT("左拖微调构图   主屏切换机位")):
                    TEXT("左拖平移   右拖旋转   捏合缩放"),Pad+345,BarY+10,10.5f,Soft);
                const TCHAR* InputMode=Mode->PointerMode==1?TEXT("触控板"):Mode->PointerMode==2?TEXT("鼠标"):TEXT("自动");
                Hint(573,TEXT("T"),InputMode);
            }
            Hint(bFull?684.f:266.f,TEXT("H"),TEXT("隐藏提示"));
        }
        if (W>=1160.f)
        {
            Panel(W-Pad-286,BarY,286,40);
            Text(FString::Printf(TEXT("桥面高 %.0f m    桥宽 %.0f m    河宽 %.0f m"),P.BridgeHeight,P.BridgeWidth,P.WaterWidth),
                 W-Pad-143,BarY+10,11.25f,Ink,true);
        }
    }

    APlayerController* PC=GetOwningPlayerController();
    if (!PC || !PC->PlayerCameraManager) return;
    const FVector Eye=PC->PlayerCameraManager->GetCameraLocation();
    if(Track&&Mission.Duration>0.)
    {
        const FVector At=Track->Sample(Mission.Time,Mission.Duration);
        const FVector Point=StudioWorld(Track->Target);
        const double Range=FVector::Distance(Track->Target,At);
        const bool Done=Mission.Time>=Mission.Duration;
        const float Progress=float(FMath::Clamp(Mission.Time/Mission.Duration,0.,1.));
        const double Contrast=P.Transmission(Range)*100.;
        const auto Blocked=[&](FVector From,FVector To)
        {
            // Omit the final half metre at the inspection surface itself.
            return FVector::DistSquared(From,To)>2500.&&Mode->IsStudioOccluded(From,To-(To-From).GetSafeNormal()*50.);
        };
        const bool Interposed=Blocked(StudioWorld(At),Point);
        const float Width=FMath::Min(636.f,W-2*Pad);
        if(W>410.f&&H>=350.f)
        {
            const float Y=H-Pad-(H>=405.f?121.f:72.f);
            Panel(Pad,Y,Width,72);
            const TCHAR* Status=Done?TEXT("演练结束"):Animate?TEXT("演练中"):TEXT("已定格");
            Text(Status,Pad+12,Y+6,12.f,Animate?Mint:Gold);
            Text(FString::Printf(TEXT("%04.1f / %.0f s"),Mission.Time,Mission.Duration),Pad+99,Y+7,11.f,Ink);
            Text(FString::Printf(TEXT("距观察点 %.1f m"),Range),Pad+12,Y+35,11.5f,Ink);
            Text(FString::Printf(TEXT("标高 %.1f m"),At.Z),Pad+158,Y+35,11.5f,Soft);
            if(Width>=505.f)
            {
                Text(FString::Printf(TEXT("估计对比保留 %.0f%%"),Contrast),Pad+281,Y+35,11.5f,Contrast<40.?Gold:Soft);
                Text(Interposed?TEXT("构件遮挡视线"):TEXT("未见主体遮挡"),Pad+281,Y+7,11.f,Interposed?Gold:Mint);
            }
            if(Width>=616.f)
            {
                const float Fov=PC->PlayerCameraManager->GetFOVAngle();
                const double Heading=FMath::Fmod(PC->PlayerCameraManager->GetCameraRotation().Yaw+450.,360.);
                Text(FString::Printf(TEXT("镜头朝向 %03d°"),FMath::RoundToInt(Heading)%360),Pad+460,Y+7,11.f,Ink);
                Text(FString::Printf(TEXT("水平视场 %.0f°"),Fov),Pad+460,Y+35,11.5f,Soft);
            }
            Rect(Pad,Y+69,Width,3,Key);
            Rect(Pad,Y+69,Width*Progress,3,Mint);
        }
        auto Project=[&](FVector World,FVector2D& Pos)
        {
            if(!PC->ProjectWorldLocationToScreen(World,Pos,true))return false;
            Pos/=double(S);
            return Pos.X>=2&&Pos.Y>=2&&Pos.X<W-2&&Pos.Y<H-2&&
                !Occupied.ContainsByPredicate([&](const FBox2D& Area){return Area.IsInside(Pos);});
        };
        // Only the focus route is drawn. Camera overlays never substitute for a live feed.
        if(!Onboard&&Track->Points.Num()>1)
        {
            auto DrawReference=[&](const TArray<FVector>& Pts,bool Loop,const FLinearColor& Color)
            {
                if(Pts.Num()<2)return;
                for(int32 Index=0;Index<Pts.Num()-(Loop?0:1);++Index)
                {
                    FVector2D A;
                    bool PrevOK=false;
                    for(int32 J=0;J<=12;++J)
                    {
                        const FVector V=StudioWorld(FMath::Lerp(Pts[Index],Pts[(Index+1)%Pts.Num()],J/12.));
                        FVector2D B(0.,0.);
                        const bool OK=Project(V,B)&&!Blocked(Eye,V);
                        if(OK&&PrevOK)Line(A.X,A.Y,B.X,B.Y,Color,1.3f);
                        A=B;PrevOK=OK;
                    }
                }
            };
            DrawReference(Track->Area,true,Draft?Gold:Mint);
            DrawReference(Track->Baseline,false,FLinearColor(.36f,.76f,1.f,.86f));
            FVector2D Previous(0.,0.);
            bool HasPrevious=false;
            const int32 Steps=8*(Track->Points.Num()-1);
            for(int32 I=0;I<=Steps;++I)
            {
                const double U=double(I)/Steps;
                const FVector World=StudioWorld(Track->Sample(U,1.));
                FVector2D Next(0.,0.);
                const bool Visible=Project(World,Next)&&!Blocked(Eye,World);
                if(Visible)
                {
                    const FLinearColor Tint=Draft?Gold:U<=Progress?Mint:FLinearColor(.42f,.78f,1.f,.84f);
                    if(HasPrevious&&(!Draft||I%2))
                    {
                        Line(Previous.X,Previous.Y,Next.X,Next.Y,Back,3.4f);
                        Line(Previous.X,Previous.Y,Next.X,Next.Y,Tint,1.65f);
                    }
                    if(I%8==0){Rect(Next.X-3,Next.Y-3,6,6,Back); Rect(Next.X-2,Next.Y-2,4,4,Tint);}
                    Previous=Next;
                }
                HasPrevious=Visible;
            }
        }
        FVector2D Aim;
        if(Project(Point,Aim)&&!Blocked(Eye,Point))
        {
            const float X=float(Aim.X), Y=float(Aim.Y);
            for(int32 I:{-1,1})for(int32 J:{-1,1})
            {
                Line(X+I*14,Y+J*6,X+I*14,Y+J*14,Back,4);
                Line(X+I*6,Y+J*14,X+I*14,Y+J*14,Back,4);
                Line(X+I*14,Y+J*6,X+I*14,Y+J*14,Gold,2);
                Line(X+I*6,Y+J*14,X+I*14,Y+J*14,Gold,2);
            }
            Occupied.Emplace(Aim-FVector2D(18,18),Aim+FVector2D(18,18));
        }
    }
    if(!P.bLabels)return;
    struct FLabeledPoint { FVector2D Position; const FStudioObject* Object; };
    TArray<FLabeledPoint,TInlineAllocator<7>> Points;
    int32 Obscured=0;
    for (const FStudioObject& O : P.Objects)
    {
        if (O.Kind!=TEXT("drone")) continue;
        if(Onboard&&O.Id==Mission.Focus)continue;
        const FVector Anchor=StudioWorld(Mode->AircraftPosition(O)+FVector(0,0,O.H*.56));
        FVector2D Screen;
        if (!PC->ProjectWorldLocationToScreen(Anchor,Screen,true)) continue;
        const FVector2D Pos=Screen/double(S);
        if (Pos.X<6 || Pos.X>W-6 || Pos.Y<7 || Pos.Y>H-7) continue;
        if (Mode->IsStudioOccluded(Eye,Anchor))
        {
            ++Obscured;
            continue;
        }
        if (Occupied.ContainsByPredicate([&](const FBox2D& Area){ return Area.IsInside(Pos); })) continue;
        Points.Add(FLabeledPoint{Pos,&O});
    }
    if (Obscured>0 && H>310)
    {
        Panel(Pad,Pad+72,180,31);
        Text(FString::Printf(TEXT("结构遮挡   %d 架未标注"),Obscured),Pad+11,Pad+77,11.5f,Gold);
    }
    // Reserve all anchors before placing the selected label, then the remaining
    // labels. If every alternate would hide another object, only draw a dot.
    for (const FLabeledPoint& Pt : Points)
        Occupied.Emplace(Pt.Position-FVector2D(8,8),Pt.Position+FVector2D(8,8));
    const FVector2D Choices[]={{0,-30},{0,30},{-39,0},{39,0},{-32,-30},{32,-30},{-32,30},{32,30}};
    for (int32 Pass=0; Pass<2; ++Pass)
    {
        for (const FLabeledPoint& Pt : Points)
        {
            const bool bSelected=Pt.Object->Id==(Track?Mission.Focus:Mode->Selected);
            if (bSelected!=(Pass==0)) continue;
            const FLinearColor Tint=bSelected ? Gold : Mint;
            const float X=float(Pt.Position.X), Y=float(Pt.Position.Y);
            Rect(X-4,Y-4,8,8,Back);
            Rect(X-2,Y-2,4,4,Tint);
            for (const FVector2D& Offset : Choices)
            {
                const FVector2D Middle=Pt.Position+Offset;
                const FBox2D Area(Middle-FVector2D(24,14),Middle+FVector2D(24,14));
                if (Area.Min.X<4 || Area.Min.Y<4 || Area.Max.X>W-4 || Area.Max.Y>H-4) continue;
                if (Occupied.ContainsByPredicate([&](const FBox2D& Other){return Area.Intersect(Other);})) continue;
                Occupied.Add(Area);
                const float A=float(Middle.X), B=float(Middle.Y);
                Line(X,Y,A,B,Tint,1.2f);
                Rect(A-22,B-12,44,24,bSelected?Gold:Back);
                if (!bSelected) Rect(A-22,B-12,44,1.5f,Tint);
                Text(Pt.Object->Id,A,B-9,11.5f,bSelected?FLinearColor(.015f,.041f,.049f):Ink,true);
                break;
            }
        }
    }
}
