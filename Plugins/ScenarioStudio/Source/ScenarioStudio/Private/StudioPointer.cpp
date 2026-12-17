#include "StudioPointer.h"
#include "Engine/GameViewportClient.h"
#include "Framework/Application/SlateApplication.h"
#include "Widgets/SWindow.h"

#if PLATFORM_WINDOWS
#include "Windows/WindowsApplication.h"
#include "Windows/AllowWindowsPlatformTypes.h"
THIRD_PARTY_INCLUDES_START
#include <wrl/client.h>
#include <directmanipulation.h>
THIRD_PARTY_INCLUDES_END

namespace
{
using Microsoft::WRL::ComPtr;

// Windows normally converts trackpad scrolling to wheel messages. Let
// Direct Manipulation provide separate translation and scale when available.
// The manually updated viewport belongs only to this preview's game window.
class FStudioWindowsPointer final : public IStudioPointer, public IWindowsMessageHandler
{
    HWND Window;
    TSharedPtr<FWindowsApplication> App;
    ComPtr<IDirectManipulationManager> Manager;
    ComPtr<IDirectManipulationUpdateManager> Updates;
    ComPtr<IDirectManipulationViewport> Viewport;
    ComPtr<IDirectManipulationContent> Content;
    FStudioMotion Motion;
    int32 Preference=0;
    bool bPrecision=false,bContact=false,bPinching=false,bTracking=false,bOrbit=false;
    float LastScale=1.f;
    FVector2D LastOffset=FVector2D::ZeroVector,Cursor=FVector2D::ZeroVector;
    double LastPadTime=-10.,LastContactTime=-10.;
    RECT Bounds{};

    bool Initialize()
    {
        if(!::GetClientRect(Window,&Bounds)||Bounds.right<1||Bounds.bottom<1)return false;
        if(FAILED(::CoCreateInstance(__uuidof(DirectManipulationManager),nullptr,CLSCTX_INPROC_SERVER,
                 IID_PPV_ARGS(Manager.GetAddressOf()))))return false;
        if(FAILED(Manager->GetUpdateManager(IID_PPV_ARGS(Updates.GetAddressOf())))||
           FAILED(Manager->CreateViewport(nullptr,Window,IID_PPV_ARGS(Viewport.GetAddressOf()))))return false;
        const auto Flags=static_cast<DIRECTMANIPULATION_CONFIGURATION>(
            DIRECTMANIPULATION_CONFIGURATION_INTERACTION|DIRECTMANIPULATION_CONFIGURATION_TRANSLATION_X|
            DIRECTMANIPULATION_CONFIGURATION_TRANSLATION_Y|DIRECTMANIPULATION_CONFIGURATION_SCALING);
        if(FAILED(Viewport->ActivateConfiguration(Flags))||
           FAILED(Viewport->SetViewportOptions(DIRECTMANIPULATION_VIEWPORT_OPTIONS_MANUALUPDATE))||
           FAILED(Viewport->SetViewportRect(&Bounds))||
           FAILED(Viewport->GetPrimaryContent(IID_PPV_ARGS(Content.GetAddressOf())))||
           FAILED(Manager->Activate(Window))||FAILED(Viewport->Enable()))return false;
        return SUCCEEDED(Updates->Update(nullptr));
    }
    void UpdateContact()
    {
        if(!bContact||!bPrecision)return;
        Updates->Update(nullptr);
        DIRECTMANIPULATION_STATUS Status{};
        float M[6]{};
        if(FAILED(Viewport->GetStatus(&Status))||FAILED(Content->GetContentTransform(M,6)))return;
        if(M[0]>.001f&&FMath::IsFinite(M[0])&&FMath::IsFinite(M[4])&&FMath::IsFinite(M[5]))
        {
            const float Scale=M[0];
            const FVector2D Offset(M[4],M[5]);
            const double LogScale=FMath::Loge(double(Scale)/LastScale);
            // Pinch translations include scaling around the fingers. Applying
            // that translation as well would shove the bridge out of frame.
            bPinching|=FMath::Abs(Scale-1.f)>.0001f;
            if(bPinching)Motion.Zoom+=FMath::Clamp(LogScale,-.55,.55);
            else Motion.Pan+=Offset-LastOffset;
            LastOffset=Offset;
            LastScale=Scale;
        }
        if(Status==DIRECTMANIPULATION_READY ||
           (Status!=DIRECTMANIPULATION_RUNNING && FPlatformTime::Seconds()-LastContactTime>1.))
        {
            Viewport->ZoomToRect(0.f,0.f,float(Bounds.right),float(Bounds.bottom),FALSE);
            Updates->Update(nullptr);
            LastScale=1.f;LastOffset=FVector2D::ZeroVector;
            bContact=bPinching=false;
        }
    }
public:
    FStudioWindowsPointer(HWND InWindow,TSharedPtr<FWindowsApplication> InApp)
        :Window(InWindow),App(MoveTemp(InApp))
    {
        bPrecision=Initialize();
        App->AddMessageHandler(*this);
        UE_LOG(LogTemp,Display,TEXT("Scenario Studio pointer ready. Precision viewport: %d"),int32(bPrecision));
    }
    ~FStudioWindowsPointer() override
    {
        App->RemoveMessageHandler(*this);
        if(Viewport){Viewport->Stop();Viewport->Abandon();}
        if(Manager)Manager->Deactivate(Window);
    }
    virtual bool UsesPrecisionPad()const override{return bPrecision;}
    virtual FStudioMotion Consume(int32 Mode) override
    {
        Preference=Mode;
        UpdateContact();
        const FStudioMotion Result=Motion;
        Motion={};
        return Result;
    }
    virtual bool ProcessMessage(HWND H,uint32 Msg,WPARAM W,LPARAM L,int32& Result) override
    {
        if(H!=Window)return false;
        const FVector2D Pos(short(LOWORD(L)),short(HIWORD(L)));
        switch(Msg)
        {
        case WM_KILLFOCUS:
        case WM_CANCELMODE:
        case WM_CAPTURECHANGED:
            bTracking=false;
            break;
        case WM_SIZE:
            if(bPrecision && W!=SIZE_MINIMIZED && ::GetClientRect(Window,&Bounds))
                Viewport->SetViewportRect(&Bounds);
            break;
        case DM_POINTERHITTEST:
            if(bPrecision && Preference!=2)
            {
                const UINT32 Id=GET_POINTERID_WPARAM(W);
                POINTER_INPUT_TYPE Kind{};
                if(::GetPointerType(Id,&Kind)&&Kind==PT_TOUCHPAD&&SUCCEEDED(Viewport->SetContact(Id)))
                {
                    LastContactTime=FPlatformTime::Seconds();
                    bContact=true;
                    Result=0;
                    return true;
                }
            }
            break;
        case WM_LBUTTONDOWN:case WM_RBUTTONDOWN:case WM_MBUTTONDOWN:
        case WM_LBUTTONDBLCLK:case WM_RBUTTONDBLCLK:case WM_MBUTTONDBLCLK:
            bTracking=true;
            bOrbit=(W&MK_RBUTTON)!=0 || ((W&MK_LBUTTON)!=0 && (::GetKeyState(VK_MENU)&0x8000)!=0);
            Cursor=Pos;
            break;
        case WM_LBUTTONUP:case WM_RBUTTONUP:case WM_MBUTTONUP:
            bTracking=false;
            break;
        case WM_MOUSEMOVE:
            if(bTracking&&(W&(MK_LBUTTON|MK_RBUTTON|MK_MBUTTON)))
            {
                if(bOrbit)Motion.Orbit+=Pos-Cursor;
                else Motion.Pan+=Pos-Cursor;
                Cursor=Pos;
            }
            else bTracking=false;
            break;
        case WM_MOUSEWHEEL:case WM_MOUSEHWHEEL:
        {
            const int32 Delta=short(HIWORD(W));
            const bool Pinch=(W&MK_CONTROL)!=0;
            const bool Horizontal=Msg==WM_MOUSEHWHEEL;
            const double Now=FPlatformTime::Seconds();
            INPUT_MESSAGE_SOURCE Source{};
            const bool Pad=::GetCurrentInputMessageSource(&Source)&&Source.deviceType==IMDT_TOUCHPAD;
            if(!Pinch&&(Horizontal||Pad||Delta%120!=0))LastPadTime=Now;
            Motion.Wheel(Delta,Horizontal,Pinch,Pad||Now-LastPadTime<.2,Preference);
            // Leave wheel events visible to Slate. CameraInput uses this path
            // exclusively when attached, never PlayerController wheel impulses.
            break;
        }
        default:break;
        }
        return false;
    }
};
}
#include "Windows/HideWindowsPlatformTypes.h"
#endif

TSharedPtr<IStudioPointer> AttachStudioPointer(UGameViewportClient* Client)
{
#if PLATFORM_WINDOWS
    if(Client&&FSlateApplication::IsInitialized())
    {
        auto GameWindow=Client->GetWindow();
        if(!GameWindow.IsValid()&&!GIsEditor)
            GameWindow=FSlateApplication::Get().GetActiveTopLevelWindow();
        if(GameWindow.IsValid()&&GameWindow->GetNativeWindow().IsValid())
        {
            const auto Handle=GameWindow->GetNativeWindow()->GetOSWindowHandle();
            auto App=StaticCastSharedPtr<FWindowsApplication>(FSlateApplication::Get().GetPlatformApplication());
            if(Handle&&App)return MakeShared<FStudioWindowsPointer>(static_cast<HWND>(Handle),MoveTemp(App));
        }
    }
#endif
    return nullptr;
}
