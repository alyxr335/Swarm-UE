// River corridor for Scenario Studio. All geometry is in east/north/up metres.
#include "StudioGeometry.h"

#include "Math/RandomStream.h"
#include "Math/UnrealMathUtility.h"

namespace ScenarioBankDetail
{
// The scene file describes the local X/Y footprint and a compass heading.
// Keep the same reference for all parts when a single object is moved or rotated.
struct FSiteFrame
{
    const FVector Origin;
    const double Heading;
    const double C;
    const double S;

    explicit FSiteFrame(const FStudioObject& O)
        : Origin(O.X, O.Y, O.Z), Heading(O.Yaw),
          C(FMath::Cos(FMath::DegreesToRadians(O.Yaw))), S(FMath::Sin(FMath::DegreesToRadians(O.Yaw))) {}

    FVector At(double X, double Y, double Z) const
    {
        return Origin + FVector(X*C + Y*S, Y*C - X*S, Z);
    }
};

static void Building(FStudioGeometry& G, const FStudioObject& O)
{
    const FSiteFrame Frame(O);
    const double W = O.W, D = O.D, H = O.H;
    const int32 Style = O.Variant;
    FRandomStream R(int32(GetTypeHash(O.Id)));
    const char* Facing = Style==1 ? "brick" : Style==3 ? "stucco" : Style==4 ? "facade" :
        Style==2 ? "cladding" : "concrete";
    const char* Pane = Style==2 ? "glass" : Style==1 || Style==4 ? "glass2" :
        R.FRand()>.45f ? "window2" : "window";
    const bool bResidential = Style==0 || Style==3;
    const bool bMasonry = Style==1 || Style==3;
    auto Part = [&](double X, double Y, double Z, double A, double B, double C, const char* Material)
    {
        G.Box(Frame.At(X,Y,Z), FVector(A,B,C), Material, Frame.Heading);
    };

    // Imported buildings can be individually scaled down to the size of a kiosk.
    if (W < 4.0 || D < 4.0 || H < 4.0)
    {
        Part(0,0,H*.5,W,D,H,Facing);
        return;
    }

    const double Lobby = FMath::Min(4.3, H*.37);
    const int32 Floors = FMath::Clamp(int32((H-Lobby)/3.38 + .5), 1, 44);
    const double Pitch = (H-Lobby)/Floors;
    const double Setback = bMasonry ? .69 : .34;
    const double Bay = bResidential ? 3.56 : Style==4 ? 2.22 : 2.76;
    const int32 XCount = FMath::Clamp(int32(W/Bay), 2, 12);
    const int32 YCount = FMath::Clamp(int32(D/Bay), 2, 12);
    Part(0,0,.06,W+1.45,D+1.45,.14,"paving");
    Part(0,0,.129,W+1.01,D+1.01,.039,"shade");
    Part(0,0,.16,W+.57,D+.57,.13,"rock");
    Part(0,0,.26,W,D,.49,"concrete");
    Part(0,0,Lobby*.5,W-.62,D-.62,Lobby,"glass2");
    Part(0,0,Lobby-.58,W-.11,D-.11,.44,"shade");
    Part(0,0,Lobby-.17,W+.49,D+.49,.45,Facing);
    Part(0,0,(H+Lobby)*.5,W-Setback,D-Setback,H-Lobby,Pane);
    const double Inward = O.X > 0.0 ? -1.0 : 1.0;
    const double BalconySide = R.FRand()>.5f ? 1. : -1.;
    for (int32 F=0; F<Floors; ++F)
    {
        const double Z = Lobby + (F+.1)*Pitch;
        const double Slab = Pitch*(bMasonry ? .43 : Style==0 ? .32 : Style==2 ? .09 : .18);
        Part(0,0,Z,W-.04,D-.04,Slab,Facing);
        if (Style==2 && F%3==2) Part(0,0,Z+.22,W+.3,D+.3,.16,"steel");
        if (F>0 && (bResidential || bMasonry))
        {
            Part(0,0,Z+Slab*.5,W+.26,D+.26,.145,"cladding");
            Part(0,0,Z-Slab*.5,W+.11,D+.11,.16,"shade");
        }
        if (bResidential && F<18)
        {
            const double Y=BalconySide*D*.22;
            Part(Inward*W*.5,Y,Z,1.64,D*.34,.19,"concrete");
            Part(Inward*(W*.5+.74),Y,Z+.54,.105,D*.34,.91,"window2");
            Part(Inward*(W*.5+.74),Y,Z+1.03,.115,D*.34,.085,"steel");
            for (int32 Side : {-1,1})
                Part(Inward*(W*.5+.27),Y+Side*D*.166,Z+.56,1.12,.13,1.05,"cladding");
        }
        if (F<16)
        {
            // Vary the shading *per bay* rather than placing arbitrary strips
            // across panes. Offsets sit behind the projecting window reveals.
            const double Base=Z+.5*Pitch;
            const char* Blinds[]={"glass2","window2","glass","window","cladding"};
            const int32 MainBay=R.RandRange(0,YCount-1);
            const int32 SideBay=R.RandRange(0,XCount-1);
            const double PanelH=(Pitch-Slab)*.95;
            Part(Inward*((W-Setback)*.5+.035),((MainBay+.5)/YCount-.5)*D,Base,
                 .078,.91*D/YCount,PanelH,Blinds[R.RandRange(0,4)]);
            for (int32 Side : {-1,1})
            {
                const int32 Index=(SideBay+(Side<0?2:0))%XCount;
                const bool bPartial=R.FRand()>.62f;
                Part(((Index+.5)/XCount-.5)*W,Side*((D-Setback)*.5+.035),Base+(bPartial?.2:0.)*PanelH,
                     .89*W/XCount,.078,PanelH*(bPartial?.6:1.),Blinds[R.RandRange(0,4)]);
            }
        }
    }

    // Perimeter mullions and an opaque service core interrupt the curtain wall.
    const double Fin = Style == 2 ? .12 : bMasonry ? .87 : Style==4 ? .24 : .48;
    const char* Trim = Style == 2 ? "metal" : Style == 4 ? "cladding" : Facing;
    for (int32 Side : {-1,1})
    {
        for (int32 K=1; K<XCount; ++K)
            Part(W*(double(K)/XCount-.5),Side*(D*.5-.13),H*.5,Fin,.52,H,Trim);
        for (int32 K=1; K<YCount; ++K)
            Part(Side*(W*.5-.13),D*(double(K)/YCount-.5),H*.5,Style==4?.99:.52,Fin,H,Trim);
        for (int32 Corner : {-1,1})
            Part(Side*(W*.5-.22),Corner*(D*.5-.22),H*.5,.64,.64,H,Facing);
    }
    if (bMasonry || Style==4)
    {
        Part(-Inward*W*.24,-BalconySide*(D*.5-.12),H*.5,W*.32,.57,H,Facing);
        Part(Inward*(W*.5-.07),-BalconySide*D*.34,H*.5,.56,D*.16,H,Facing);
    }
    if (Style==4 || Style==2)
    {
        Part(0,0,H-.73,W+.29,D+.29,1.27,"metal");
        Part(0,0,H-.32,W+.34,D+.34,.13,"steel");
    }
    Part(-Inward*(W*.5-.15),D*.19,H*.5,.69,D*.18,H,Facing);
    // Recessed entrance, projecting fascia and three shallow landing treads.
    for (int32 I=0; I<3; ++I)
        Part(Inward*(W*.5+.76-.29*I),0,.155+.067*I,1.23,D*.404,.153,"paving");
    Part(Inward*(W*.5+1.55),0,Lobby*.78,.12,D*.49,.27,"cladding");
    Part(Inward*(W*.5+.67),0,Lobby*.79,1.83,D*.49,.23,"metal");
    Part(Inward*(W*.5-.02),0,Lobby*.37,.23,D*.34,Lobby*.72,"dark");
    for (int32 Side : {-1,1})
        Part(Inward*(W*.5+.12),Side*D*.071,Lobby*.37,.096,D*.135,Lobby*.70,"window");

    // Parapet, lift overrun and two roof chiller units with top grilles.
    Part(0,0,H-.13,W+.15,D+.15,.33,"concrete");
    Part(0,0,H+.049,W-.26,D-.26,.061,"roof");
    for (int32 Side : {-1,1})
    {
        Part(Side*(W*.5-.09),0,H+.24,.18,D,.48,Facing);
        Part(0,Side*(D*.5-.09),H+.24,W-.36,.18,.48,Facing);
    }
    const double LiftHeight=(Style==4 ? 2.24 : 1.16)+R.FRand()*.98;
    const double LiftWidth=W*(.21+R.FRand()*.24);
    Part(-W*.14,D*.12,H+LiftHeight*.5,LiftWidth,D*.35,LiftHeight,Facing);
    Part(-W*.14,D*.12,H+LiftHeight+.034,LiftWidth+.18,D*.35+.18,.13,"metal");
    if (Style==4 || Style==0)
    {
        Part(-W*.14,-D*.3,H+.19,W*.58,D*.16,.22,"glass2");
        for (int32 N=-2; N<=2; ++N)
            Part(W*(-.14+N*.109),-D*.3,H+.31,.083,D*.16,.035,"cladding");
    }
    Part(W*.23,0,H+.113,W*.21,D*.62,.098,"shade");
    for (int32 Side : {-1,1})
    {
        const double Y = Side*D*.17;
        Part(W*.24,Y,H+.49,W*.19,D*.2,.94,"steel");
        G.Cylinder(Frame.At(W*.24,Y,H+1.01),.078*FMath::Min(W,D),.11,"dark");
    }
}

static void Tree(FStudioGeometry& G, const FStudioObject& O, int32 Seed)
{
    // Each crown has its own stable sequence. Deleting a neighbour never changes it.
    FRandomStream R(int32(GetTypeHash(O.Id) ^ uint32(Seed)));
    const FSiteFrame Frame(O);
    const double H=O.H, W=O.W, D=O.D;
    const double Radius = FMath::Min(H*.018, W*.048);
    const char* Palette[] = {"leaf4","leaf","leaf2","leaf3","leaf"};
    const char* MainLeaf = Palette[FMath::Clamp(O.Variant,0,4)];
    G.Cylinder(Frame.At(0,0,.285*H),Radius,H*.57,"wood");
    const bool bColumnar = O.Variant==0;
    const double Lower=bColumnar ? .36 : O.Variant==2 ? .56 : .42;
    const double Breadth=bColumnar ? .79 : 1.;
    const double CrownHeight=bColumnar ? .65 : O.Variant==2 ? .38 : .50;
    G.Sphere(Frame.At(.051*W,0,H*(1.-CrownHeight*.5)),FVector(.59*W*Breadth,.53*D*Breadth,H*CrownHeight),MainLeaf);
    G.Cylinder(Frame.At(0,0,.049),.23*FMath::Min(W,D),.125,"shade");
    G.Cylinder(Frame.At(0,0,.106),.18*FMath::Min(W,D),.03,"wood");
    const double Phase = R.FRand()*6.283185307;
    // A crown of seven offset masses with smaller, tilted leaflet sprays.
    // The outer silhouette uses cheap narrow beams in place of fine spheres.
    for (int32 K=0; K<7; ++K)
    {
        const double Angle = Phase + K*2.39996323 + R.FRand()*.42;
        const double Reach = (.227+R.FRand()*.068)*Breadth;
        const double A=W*Reach*FMath::Cos(Angle), B=D*Reach*FMath::Sin(Angle);
        const double Z = (Lower+(.871-Lower)*(K+R.FRand())/7.)*H;
        const FVector Joint=Frame.At(A*.64,B*.64,Z-H*.106);
        G.Rod(Frame.At(0,0,H*(.224+.036*K)),Joint,Radius*.42,"wood");
        G.Beam(Joint,Frame.At(A*1.08,B*1.08,Z),Radius*.49,Radius*.58,"wood");
        const char* Tint = K<2 ? "leaf4" : K==5 ? "leaf2" : MainLeaf;
        const double Span=(.332+R.FRand()*.086)*Breadth;
        const double Lobe=FMath::Min(H*(.218+R.FRand()*.084),2.*(H-Z));
        G.Sphere(Frame.At(A,B,Z),FVector(W*Span,D*Span*(K%2?.79:1.),Lobe),Tint);
        for (int32 N=0; N<4; ++N)
        {
            const double Dir=Angle+(N-2.)*.71+R.FRand()*.34;
            const double ReachLeaf=Span*(.43+.156*R.FRand());
            const double Up=(R.FRand()-.42)*Lobe*.97;
            const FVector To=Frame.At(A+W*ReachLeaf*FMath::Cos(Dir),B+D*ReachLeaf*FMath::Sin(Dir),Z+Up);
            const char* Tip=Up<0 ? Tint : N==1 && K>3 ? "leaf5" : N%2==0 ? MainLeaf : "leaf";
            G.Beam(Frame.At(A*.92,B*.92,Z+Lobe*.11),To,W*Span*(.28+R.FRand()*.138),Lobe*.29,Tip);
        }
    }
}

static void Lamp(FStudioGeometry& G, const FStudioObject& O)
{
    const FSiteFrame Frame(O);
    const double H = O.H;
    const double Arm = (O.X<0 ? -1.0 : 1.0)*FMath::Min(2.5,.31*H);
    G.Cylinder(Frame.At(0,0,.041*H),O.W*.55,.082*H,"concrete");
    G.Cylinder(Frame.At(0,0,.097*H),O.W*.34,.19*H,"metal");
    G.Cylinder(Frame.At(0,0,.5*H),O.W*.18,H,"metal");
    for (int32 K=0; K<3; ++K) G.Cylinder(Frame.At(0,0,(.1+.032*K)*H),O.W*.35,.017*H,"orange");
    G.Rod(Frame.At(0,0,H*.84),Frame.At(Arm*.36,0,H*.975),.07,"metal");
    G.Rod(Frame.At(Arm*.36,0,H*.975),Frame.At(Arm,0,H*.975),.06,"metal");
    G.Box(Frame.At(Arm,0,H*.975),FVector(.98,.45,.134),"navy",Frame.Heading);
    G.Box(Frame.At(Arm,0,H*.975-.082),FVector(.81,.40,.054),"light",Frame.Heading);
}

static void DisplayAircraft(FStudioGeometry& G, const FStudioObject& O)
{
    // Display marker only. All four arms follow the supplied instance pose.
    const FSiteFrame Frame(O);
    const double W=O.W, D=O.D, H=O.H;
    const double Span = FMath::Min(W,D);
    auto At = [&](double X, double Y, double Z) {return Frame.At(X*W,Y*D,Z*H);};
    G.Box(At(0,0,.36),FVector(W*.265,D*.405,H*.37),"dark",O.Yaw);
    G.Box(At(0,0,.575),FVector(W*.24,D*.385,H*.113),"steel",O.Yaw);
    G.Box(At(0,-.13,.63),FVector(W*.18,D*.19,H*.082),"navy",O.Yaw);
    G.Box(At(0,.15,.64),FVector(W*.21,D*.04,H*.062),"orange",O.Yaw);
    G.Sphere(At(0,.15,.145),FVector(W*.102,D*.086,H*.282),"metal");
    G.Rod(At(0,.167,.145),At(0,.219,.145),Span*.032,"glass");
    for (int32 X : {-1,1})
    {
        G.Rod(At(X*.077,0,.34),At(X*.173,0,.03),Span*.014,"rubber");
        G.Rod(At(X*.173,-.14,.03),At(X*.173,.14,.03),Span*.011,"rubber");
        for (int32 Y : {-1,1})
        {
            G.Beam(At(.09*X,.1*Y,.42),At(.327*X,.327*Y,.58),Span*.049,.134*H,"dark");
            G.Cylinder(At(.327*X,.327*Y,.63),Span*.046,.22*H,"metal");
            G.Cylinder(At(.327*X,.327*Y,.514),Span*.041,.046*H,Y>0?"light":"red");
            G.Cylinder(At(.327*X,.327*Y,.776),Span*.024,.095*H,"rubber");
            G.Box(At(.327*X,.327*Y,.755),FVector(Span*.359,Span*.032,H*.034),"dark",O.Yaw+X*Y*33);
        }
    }
}
static void RoadVehicle(FStudioGeometry& G, double X, double Y, int32 Direction, int32 Index)
{
    const char* Paint[] = {"navy","steel","dark","red","sand","metal","steel"};
    const char* Color = Paint[Index%7];
    const double L = Index%4==0 ? 4.9 : 4.35;
    const double Z = 3.06;
    auto Part = [&](double A, double B, double C, double Width, double Length, double Height, const char* Mat)
    {
        G.Box(FVector(X+A,Y+B*Direction,Z+C),FVector(Width,Length,Height),Mat);
    };
    Part(0,0,.027,1.71,L-.38,.026,"shade");
    Part(0,0,.65,1.84,L,.66,Color);
    Part(0,-.21,1.196,1.686,L*.586,.51,"glass");
    Part(0,-.25,1.48,1.62,L*.533,.128,Color);
    Part(0,-.18,1.22,1.71,.102,.52,"dark");
    for (int32 Side : {-1,1})
    {
        Part(Side*.613,L*.5,.765,.466,.05,.144,"light");
        Part(Side*.655,-L*.5,.77,.37,.06,.154,"red");
        for (int32 Axle : {-1,1})
        {
            const double B = Y+Axle*L*.312;
            G.Rod(FVector(X+Side*.736,B,Z+.342),FVector(X+Side*.94,B,Z+.342),.335,"rubber");
            G.Rod(FVector(X+Side*.94,B,Z+.342),FVector(X+Side*.946,B,Z+.342),.207,"metal");
        }
    }
}

static void Boulevard(FStudioGeometry& G, const FStudioParams& P, int32 Side)
{
    const double Bank=P.WaterWidth*.5, W=P.RoadWidth;
    const double Axis = Side*(Bank+12+W*.5);
    const int32 Lanes = FMath::Clamp(int32(W/6.0),1,3);
    const double LaneWidth = (W*.5-.22)/Lanes;
    G.Box(FVector(Axis,0,2.97),FVector(W,2300,.18),"asphalt");
    for (int32 Dir : {-1,1})
    {
        const double Edge = Axis+Dir*W*.5;
        G.Box(FVector(Edge+Dir*.102,0,3.08),FVector(.22,2300,.212),"concrete");
        G.Box(FVector(Edge-Dir*.218,0,3.075),FVector(.123,2250,.029),"marking");
        G.Box(FVector(Axis+Dir*.098,0,3.076),FVector(.112,2250,.032),"orange");
        for (int32 Lane=1; Lane<Lanes; ++Lane)
        {
            const double X=Axis+Dir*Lane*LaneWidth;
            for (int32 K=-70; K<=70; ++K)
                G.Box(FVector(X,K*8.,3.075),FVector(.128,3.55,.03),"marking");
        }
        for (int32 K=-12; K<=12; ++K)
        {
            G.Box(FVector(Edge-Dir*.515,22.0*K+8,3.076),FVector(.33,.78,.03),"dark");
            if (FMath::Abs(K)>4) continue;
            for (int32 N=0; N<5; ++N)
                G.Box(FVector(Edge-Dir*.515,22.0*K+7.71+N*.145,3.101),FVector(.336,.041,.028),"metal");
        }
    }
    // Keep vehicles away from the underpass and from marked crossings.
    FRandomStream R(P.Seed + (Side>0?127:103));
    for (int32 K=-9; K<=9; ++K)
    {
        if (K==0) continue;
        const int32 Dir=R.FRand()>.5f ? 1 : -1;
        const int32 Lane = R.RandRange(0,Lanes-1);
        const double Y = K*32.0 + R.FRand()*11.0 - 5.5;
        if (FMath::Abs(FMath::Abs(Y)-85.4)<8.0) continue;
        RoadVehicle(G, Axis+Dir*(Lane+.5)*LaneWidth,Y,Dir,R.RandRange(0,41));
    }
    for (int32 End : {-1,1})
    {
        const int32 Bars = int32(W/.88);
        for (int32 K=0; K<Bars; ++K)
        {
            const double X = Axis + (K-.5*(Bars-1))*.88;
            G.Box(FVector(X,End*85.4,3.094),FVector(.43,3.27,.031),"marking");
        }
        G.Box(FVector(Axis-W*.237*End,End*89.7,3.077),FVector(W*.431,.36,.034),"marking");
        G.Box(FVector(Axis+W*.237*End,End*81.1,3.077),FVector(W*.431,.36,.034),"marking");
    }
}

static void RiverWall(FStudioGeometry& G, double Bank, int32 Side, int32 Seed, bool bMarina)
{
    // X is distance inland from the water line. Along the river, Y remains north.
    auto Point = [&](double X,double Y,double Z) {return FVector(Side*(Bank+X),Y,Z);};
    auto Part = [&](double X,double Y,double Z,double W,double D,double H,const char* Mat)
    {
        G.Box(Point(X,Y,Z),FVector(W,D,H),Mat);
    };
    Part(.61,0,.01,1.38,2300,6.06,"concrete");
    Part(.6,0,-1.21,1.46,2300,3.49,"rock");
    Part(.52,0,2.87,1.35,2300,.096,"shade");
    Part(.91,0,3.104,2.1,2280,.21,"paving");
    Part(2.6,0,3.056,1.93,2280,.118,"paving");
    Part(9.04,0,3.041,5.86,2280,.176,"paving");
    // Warm paving and a continuous kerb separate the cycle route from the street.
    // The clear band between the furniture and lamp posts is 2.8 m wide.
    Part(8.89,0,3.132,2.51,2280,.036,"brick");
    Part(10.38,0,3.142,.38,2280,.062,"weathered");
    Part(7.66,0,3.151,.076,2280,.023,"marking");
    Part(10.10,0,3.151,.076,2280,.023,"marking");
    for (int32 K=-45; K<=45; ++K)
    {
        const double Y=K*6.;
        if (FMath::Abs(FMath::Abs(Y)-85.4)>3.)
            Part(8.89,Y,3.158,.074,2.19,.026,"marking");
        if (K%4==0)
        {
            // Recessed path lights flanking the coping, on the landward face.
            Part(.98,Y,3.32,.19,.37,.26,"shade");
            Part(1.083,Y,3.35,.036,.27,.085,"light");
        }
        Part(1.31,Y,3.208,1.24,.033,.013,"joint");
    }
    for (int32 End : {-1,1})
    {
        for (int32 N=-2; N<=2; ++N)
            Part(8.89,End*(85.4+.64*N),3.171,2.49,.317,.018,"marking");
    }
    Part(6.24,0,3.062,.218,2100,.18,"concrete");
    Part(.74,0,3.293,.29,1210,.27,"concrete");
    for (int32 K=-72; K<=72; ++K)
    {
        const double Y = 5.0*K;
        Part(.74,Y,3.829,.105,.122,1.14,"metal");
        Part(.74,Y+2.5,3.83,.08,.08,1.135,"metal");
        Part(.66,Y,1.55,1.71,.23,3.19,"rock");
        Part(.76,Y,3.207,1.74,.044,.02,"dark");
        if (K%3==0)
        {
            G.Rod(Point(-.21,Y+1.91,1.63),Point(-.06,Y+1.91,1.63),.17,"metal");
            G.Rod(Point(-.224,Y+1.91,1.63),Point(-.21,Y+1.91,1.63),.124,"dark");
        }
    }
    for (double Z : {3.56,3.81,4.064,4.374})
        G.Rod(Point(.74,-360,Z),Point(.74,362.5,Z),Z>4.3?.059:.026,"metal");
    for (int32 K=-7; K<=7; ++K)
    {
        if (K==0) continue;
        const double Y=K*41.0;
        // Descent ladders and an orange flotation ring give a familiar scale cue.
        for (int32 Sign : {-1,1})
        {
            G.Rod(Point(-.46,Y+Sign*.32,.2),Point(-.46,Y+Sign*.32,3.719),.041,"metal");
            G.Rod(Point(-.46,Y+Sign*.32,3.719),Point(.25,Y+Sign*.32,3.719),.04,"metal");
            G.Cylinder(Point(.25,Y+Sign*.32,3.45),.042,.54,"metal");
        }
        for (int32 Step=0; Step<10; ++Step)
            G.Rod(Point(-.46,Y-.316,.33+Step*.30),Point(-.46,Y+.316,.33+Step*.30),.033,"metal");
        auto RingPoint = [&](int32 N)
        {
            const double Angle = N*.3926990817;
            return Point(.596,Y+1.46+.335*FMath::Cos(Angle),3.85+.335*FMath::Sin(Angle));
        };
        for (int32 N=0; N<16; ++N) G.Rod(RingPoint(N),RingPoint(N+1),.067,N%4==0?"marking":"orange");
    }
    // Fixed, discontinuous rock revetments and short reeds at the normal
    // high-water mark. Both remain tied to the wall as water levels change.
    FRandomStream R(Seed + (Side>0 ? 251 : 337));
    for (int32 K=-173; K<=173; ++K)
    {
        const double Y = 1.26*K+R.FRand()*.39;
        const double Height = .26+.55*R.FRand();
        const double Width = 1.22+.59*R.FRand();
        if (FMath::Abs(Y)<20 || FMath::Abs(FMath::Fmod(FMath::Abs(Y)+20.5,41.)-20.5)<1.5) continue;
        if (bMarina && FMath::Abs(FMath::Fmod(FMath::Abs(Y),108.)-54.)<5.) continue;
        const double Exposure=.45+.36*FMath::Sin(Y*.092+Side)+.18*FMath::Cos(Y*.51);
        if (Exposure<.18) continue;
        const double Shift=.33+1.35*Exposure;
        G.Beam(Point(-.044,Y-.14,-.48),Point(-Shift,Y+.43,Height*.35),Width,Height,"rock");
        if (Exposure>.58)
            G.Box(Point(-Shift-.12,Y,-.021),{Height+.19,Width*.48,Height*.61},
                  K%3==0?"facade":"rock",R.FRand()*105.);
        if (Exposure>.61 && K%2==0)
        {
            // Emergent plants root in the shoals. Static base height lets rising
            // water inundate the beds instead of lifting them with the boats.
            G.Box(Point(-Shift*.55,Y,.04),{Shift,1.96,.43},"moss",R.FRand()*16.-8.);
            for (int32 N=0; N<8; ++N)
            {
                const double Axis=Y+R.FRand()*1.84-.92;
                const double Top=.47+R.FRand()*1.15;
                const double Root=Shift*(.23+R.FRand()*.55);
                G.Beam(Point(-Root,Axis,.18),Point(-Root-.12-R.FRand()*.42,Axis+R.FRand()*.47-.19,Top),
                       .15,.096,N%3==0?"reed":"leaf3");
            }
        }
    }
    for (int32 K=-7; K<=7; ++K)
    {
        if (K==0) continue;
        const double Y=36.0*K+R.FRand()*9.-4.5;
        Part(6.75,Y,3.51,.62,2.13,.115,"wood");
        Part(6.51,Y,3.81,.12,2.13,.415,"wood");
        for (int32 End : {-1,1}) Part(6.74,Y+End*.76,3.34,.45,.134,.42,"metal");
        Part(7.24,Y+2.47,3.54,.61,.55,.85,"navy");
        Part(7.24,Y+2.47,4.053,.67,.63,.11,"metal");
        if (K%3!=0)
        {
            // Short seating pockets in the planting strip, clear of the kerbs.
            const double Length=6.+R.FRand()*11.;
            Part(4.91,Y,3.083,1.94,Length+.38,.23,"facade");
            Part(4.91,Y,3.20,1.68,Length,.13,"shade");
            for (int32 N=-5; N<=5; ++N)
            {
                const double B=Y+N*Length*.087;
                const double H=.31+R.FRand()*.47;
                G.Box(Point(4.85,B,3.22+H*.5),{1.28,Length*.102,H},
                      N%3==0?"leaf4":N%2?"leaf3":"leaf",R.FRand()*18.-9.);
            }
        }
    }
}

// Fill the gaps between generated blocks with service paving. Work from the
// actual footprints, not an assumed grid pitch, and leave no phantom parcels
// when a row is removed. Arbitrary user rotations are not road-generation hints.
static void Courtyards(FStudioGeometry& G, const FStudioParams& P, int32 Side, int32 End, double Outer)
{
    TArray<double> Rows;
    for (const FStudioObject& O : P.Objects)
    {
        if (O.Kind==TEXT("building") && O.X*Side>Outer+44 && O.Y*End>=36 && O.Yaw==0.0)
            Rows.AddUnique(O.Y*End);
    }
    if (Rows.IsEmpty()) return;
    Rows.Sort();
    const double Entry = Outer+39.;
    const double Length = FMath::Max(0.,Rows.Last()-16.);
    G.Box(FVector(Side*Entry, End*(17.+Length*.5),3.026),FVector(4.24,Length,.113),"asphalt");
    double LastEdge = 17.;
    for (const double Row : Rows)
    {
        double MinY=Row, MaxY=Row, FarX=Entry;
        for (const FStudioObject& O : P.Objects)
        {
            const double X=Side*O.X;
            if (O.Kind!=TEXT("building") || X<=Outer+44 || O.Y*End!=Row || O.Yaw!=0.0) continue;
            MinY = FMath::Min(MinY, Row-O.D*.5);
            MaxY = FMath::Max(MaxY, Row+O.D*.5);
            FarX = FMath::Max(FarX, X+O.W*.5);
            G.Box(FVector(Side*X,O.Y,3.008),FVector(O.W+1.94,O.D+1.94,.124),"paving");
        }
        const double Lane = FMath::Min(5.18, MinY-LastEdge-1.14);
        if (Lane>1.6 && FarX>Entry+3.)
        {
            const double Axis = MinY-1.1-Lane*.5;
            const double Width = FarX-Entry-2.;
            const double MidX = Side*(Entry+2.0+Width*.5);
            G.Box(FVector(MidX,End*Axis,3.014),FVector(Width,Lane,.109),Lane>3.9?"asphalt":"paving");
            G.Box(FVector(MidX,End*(Axis+Lane*.5+.53),3.015),FVector(Width,1.1,.092),"paving");
            if (Lane>3.9)
                G.Box(FVector(MidX,End*(Axis-Lane*.5+.19),3.09),FVector(Width,.132,.036),"marking");
        }
        LastEdge=FMath::Max(LastEdge,MaxY);
    }
}

// Low-detail background only, entirely beyond |x|=300 or |y|=330. It is
// independent of the editable building count and the parcel generation loop.
static void Skyline(FStudioGeometry& G, const FStudioParams& P, int32 Side)
{
    FRandomStream R(P.Seed+(Side>0 ? 1901 : 2431));
    const double Outer=P.WaterWidth*.5+12.+P.RoadWidth;
    const char* Wall[]={"concrete","cladding","stucco","facade","metal"};
    auto Tower = [&](double X, double Y, double Storeys)
    {
        const int32 Type=R.RandRange(0,4);
        const double W=16.+R.FRand()*13., D=17.+R.FRand()*11.;
        const double Height=13.+R.FRand()*Storeys*3.3;
        const char* Material=Wall[Type];
        const char* Glazing=Type==0?"glass":Type%2?"glass2":"window";
        // Keep the same footprint and overall height, but set back the top
        // storeys on some towers and break up the skyline with mechanical roofs.
        const double Crown=Height>34. && (Type==1 || Type==4) ? Height*.234 : 0.;
        const double Cornice=Height-Crown;
        G.Box({X,Y,3.+Cornice*.5},{W,D,Cornice},Glazing);
        G.Box({X,Y,Cornice+2.45},{W+.85,D+.85,1.51},Material);
        if (Crown>0.)
        {
            G.Box({X,Y,Cornice+3.21},{W-.38,D-.38,.10},"roof");
            G.Box({X,Y,Cornice+3.+Crown*.5},{W*.71,D*.78,Crown},"glass");
            G.Box({X,Y,Height+2.61},{W*.75,D*.83,.92},Material);
            G.Box({X-Side*.21*W,Y,3.+Cornice+Crown*.5},{W*.19,D*.79,Crown},"cladding");
        }
        G.Box({X+W*.12,Y,Height+4.1},{W*.41,D*.44,2.36},Material);
        G.Box({X-Side*W*.4,Y,3.+Cornice*.5},{W*.21,D+.53,Cornice},Material);
        if (Type==2 || Type==4)
            G.Box({X,Y+D*.32,3.+Cornice*.5},{W+.51,D*.29,Cornice},Material);
        const double Spacing=Type==0 ? 6.8 : Type<3 ? 4.4 : 5.7;
        for (double Z=6.2; Z<Cornice+1.2; Z+=Spacing)
            G.Box({X,Y,Z},{W+.21,D+.21,Type==0?.42:Type<3?1.29:2.12},Material);
        for (int32 K=-1; K<=1; ++K)
        {
            G.Box({X,Y+K*D*.282,3.+Cornice*.5},{W+.54,.69,Cornice},"cladding");
            if (Type!=3)
                G.Box({X+K*W*.28,Y,3.+Cornice*.5},{Type==0?.41:.97,D+.55,Cornice},Material);
        }
    };
    G.Box({Side*313.,0,3.01},{8.,1480.,.105},"asphalt");
    for (int32 I=-14; I<=14; ++I)
    {
        const double Y=I*42.;
        if (I!=0) Tower(Side*(343.+9*R.FRand()),Y,12.);
        if (I%3!=0) Tower(Side*(392.+R.FRand()*19.),Y+19.,21.);
        // A continuous line of shrubs with varying heights along the ring road.
        if (I==0) continue;
        for (int32 J=0; J<3; ++J)
        {
            const double H=2.6+4.*R.FRand();
            const double X=Side*(322.+R.FRand()*4.);
            const double Centre=Y+12.2*(J-1)+R.FRand()*7.-3.5;
            G.Sphere({X,Centre,3.35},{7.,9.+R.FRand()*14.,H*1.83},J==0?"leaf4":"leaf3");
        }
    }
    for (int32 End : {-1,1})
    {
        for (int32 Row=0; Row<3; ++Row)
        {
            const double Y=354.+Row*60.;
            G.Box({Side*(Outer+300.)*.5,End*(Y+21.),3.01},{300.-Outer,7.,.108},"asphalt");
            for (int32 I=0; I<5; ++I)
            {
                const double X=Outer+22.+I*41.;
                if (I==0 || Row!=0 || I%2==0)
                    Tower(Side*(X+R.FRand()*9.),End*(Y+4.*R.FRand()),9.+Row*6.);
                G.Sphere({Side*(X-7.),End*(Y-14.),3.1},{23.+R.FRand()*17.,12.,4.+R.FRand()*7.},I%2?"leaf3":"leaf");
            }
        }
    }
    // A lower arched crossing closes each long channel view. Its approaches
    // continue over both riverside roads; all distant piers use coarse meshes.
    const double Y=Side*515.;
    G.Box({0,Y,13.},{360.,11.,2.1},"concrete");
    const double Span=P.WaterWidth*.5+3.;
    for (int32 End : {-1,1})
    {
        G.Beam({End*180.,Y,13.},{End*309.,Y,2.04},11.,2.1,"concrete");
        for (double Offset : {Span,Outer+8.,(Outer+188.)*.5,180.,218.,254.,282.})
        {
            const double H=9.-FMath::Max(0.,Offset-180.)*.085;
            for (int32 Edge : {-1,1})
                G.Box({End*Offset,Y+Edge*3.,3.+H*.5},{2.,2.,H+.14},"concrete");
        }
    }
    for (int32 Edge : {-1,1})
    {
        G.Box({0,Y+Edge*5.,14.7},{360.,.35,1.3},"steel");
        const auto Crown=[&](int32 I)
        {
            const double T=I/12.;
            return FVector(Span*T,Y+Edge*4.6,14.+(1.-T*T)*Span*.36);
        };
        for (int32 I=-12; I<12; ++I)
        {
            G.Beam(Crown(I),Crown(I+1),1.,1.18,"steel");
            if (I%2==0 && I>-12) G.Box({Crown(I).X,Crown(I).Y,(14.+Crown(I).Z)*.5},
                                        {.23,.23,Crown(I).Z-14.},"metal");
        }
    }
}

static void ParkAndSites(FStudioGeometry& G, const FStudioParams& P, int32 Side)
{
    const double Bank = P.WaterWidth*.5, Outer=Bank+12+P.RoadWidth;
    auto Part = [&](double Offset,double Y,double Z,double Width,double Depth,double Height,const char* Mat)
    {
        G.Box(FVector(Side*(Outer+Offset),Y,Z),FVector(Width,Depth,Height),Mat);
    };
    FRandomStream Shrubs(P.Seed+(Side>0?419:761));
    FRandomStream Planting(P.Seed+(Side>0?937:359));
    Part(1.55,0,3.025,3.1,2300,.19,"paving");
    for (int32 End : {-1,1})
    {
        Part(11.4,End*197.5,3.005,2.76,351,.084,"paving");
        Part(39,End*197.5,3.014,3.61,351,.094,"paving");
        Courtyards(G,P,Side,End,Outer);
        for (int32 K=0; K<6; ++K)
        {
            const double Y=End*(29.4+K*56.0);
            Part(20,Y,3.011,35.6,2.83,.137,"paving");
            Part(24.1,Y+End*28.0,2.996,21.5,52,.048,K%2==0?"grass2":"grass");
            if (K!=0 || P.Task!=3)
            {
                // A diagonal footpath and planted islands inside the park only.
                const double X0=Side*(Outer+12.);
                const double Y0=Y+End*5.;
                const double Y1=Y+End*(33.+Shrubs.FRand()*16.);
                const double X1=Side*(Outer+37.6);
                const FVector From(X0,Y0,3.014),To(X1,Y1,3.014);
                const FVector Mid=FMath::Lerp(From,To,.44)+FVector(Side*(Planting.FRand()-.5)*6.,0.,0.);
                G.Beam(From,Mid,1.83,.095,"paving");
                G.Beam(Mid,To,1.83,.095,"paving");
                for (int32 N=0; N<4; ++N)
                {
                    const double Offset=18.+N*3.26+Planting.FRand()*1.38;
                    const double Axis=Y+End*((N<2?39.:11.)+Planting.FRand()*7.-3.5);
                    const double H=.88+Shrubs.FRand()*.81;
                    const double Length=9.+Shrubs.FRand()*4.;
                    G.Sphere({Side*(Outer+Offset),Axis,2.73},{5.8,Length,H*2.},N<2?"leaf3":"leaf4");
                    if (K<4)
                    {
                        const double X=Offset+(N<2?1.7:-1.7);
                        G.Sphere({Side*(Outer+X),Axis+End*2.3,3.07},{3.6,Length*.54,H*1.58},N%2?"leaf2":"leaf");
                    }
                }
            }
            // Low planted beds keep the editable trees legible above them.
            for (int32 Strip=0; Strip<3; ++Strip)
            {
                const double X=Strip==0?4.2:Strip==1?14.6:35.2;
                const double Centre=Y+End*((Strip==1?38.:17.)+Shrubs.FRand()*6.-3.);
                if (K==0 && Strip==1 && P.Task==3) continue;
                const double Length=8.+Shrubs.FRand()*13.;
                Part(X,Centre,3.085,1.94,Length+.24,.20,"rock");
                Part(X,Centre,3.39,1.78,Length,.55,Strip==1?"leaf2":"leaf3");
                for (int32 N=-1; N<=1; ++N)
                {
                    const double H=.81+Shrubs.FRand()*1.46;
                    G.Sphere({Side*(Outer+X+Shrubs.FRand()*.37),Centre+N*Length*.34,3.47},
                             {2.13,Length*.38,H},N==1?"leaf2":N<0?"leaf":"leaf3");
                }
            }
        }
        if (P.Task==3)
        {
            const FVector Center(Side*(Outer+20),End*65,3.17);
            G.Cylinder(Center,9,.26,"concrete");
            G.Cylinder(Center+FVector(0,0,.16),8,.13,"navy");
            for (int32 Sign : {-1,1}) Part(20+Sign*2,End*65,3.415,.82,7,.05,"marking");
            Part(20,End*65,3.415,3.2,.89,.05,"marking");
        }
    }
    if (P.Task==1)
    {
        for (int32 K=-6; K<=6; ++K)
        {
            if (K==0) continue;
            for (int32 Col=0; Col<4; ++Col)
            {
                const int32 Tint = (Col*11+FMath::Abs(K)*3+P.Seed)%5;
                Part(62+45*Col,K*54.,3.004,43,52,.065,Tint==1?"sand":Tint<3?"grass2":"grass");
            }
        }
    }
    // Beyond the experiment area, a shaded ridge and distant woodland close
    // the horizon. They never place extra trees in the editable object bounds.
    FRandomStream R(P.Seed+(Side>0?701:829));
    for (int32 K=-10; K<=10; ++K)
    {
        const double Y=K*114.0;
        const double Height=60+R.FRand()*96;
        const double Depth=191+R.FRand()*183;
        const double X=708+R.FRand()*160;
        G.Sphere(FVector(Side*X,Y,-20),FVector(536,Depth,2.0*Height),"grass2");
        G.Sphere(FVector(Side*(X-128),Y+46,-42),FVector(372,Depth*1.17,1.68*Height),"leaf3");
    }
    // Close both sight lines past the far ends of the channel, without
    // placing hills within the editable corridor or over the bridges.
    for (int32 K=-3; K<=3; ++K)
    {
        const double Height=112.+R.FRand()*128.;
        const double Y=Side*(1230.+R.FRand()*110.);
        G.Sphere(FVector(K*184.,Y,-37.),FVector(490.,364.,Height*1.4),"grass2");
    }
    Skyline(G,P,Side);
}
static void MooredLaunch(FStudioGeometry& G, double X, double Y, double Level, int32 Forward, bool bSmall)
{
    const double Scale = bSmall ? .37 : 1.;
    auto At = [&](double A, double B, double C)
    {
        return FVector(X+A*Scale,Y+B*Forward*Scale,Level+C*Scale);
    };
    auto Part = [&](double A, double B, double C, double W, double L, double H, const char* M)
    {
        G.Box(At(A,B,C),FVector(W,L,H)*Scale,M);
    };
    Part(0,-1,.28,3.74,9.7,1.44,"navy");
    Part(0,-1,.82,3.77,9.7,.21,"orange");
    Part(0,-1,1.095,3.89,9.86,.19,"steel");
    for (int32 K=0; K<11; ++K)
    {
        const double W = 3.72-K*K*.028;
        Part(0,4.024+K*.214,.476,W,.218,1.27,"navy");
        Part(0,4.024+K*.214,1.15,W+.114,.219,.143,"steel");
    }
    Part(0,.5,1.62,2.77,5.2,.86,"steel");
    Part(0,.5,2.46,2.69,5.05,.842,"glass");
    Part(0,.5,2.97,3.12,5.58,.24,"steel");
    for (int32 S : {-1,1})
    {
        G.Rod(At(S*1.76,-5.44,1.81),At(S*1.76,3.95,1.81),.041*Scale,"metal");
        G.Rod(At(S*1.76,3.95,1.81),At(0,6.21,1.81),.041*Scale,"metal");
        for (int32 K=0; K<=5; ++K)
        {
            G.Cylinder(At(S*1.76,-5.44+K*1.878,1.48),.042*Scale,.68*Scale,"metal");
            Part(S*1.344,-2.02+K*1.009,2.44,.079,.111,.90,"steel");
        }
        for (int32 K=-1; K<=1; ++K)
            G.Cylinder(At(S*1.947,K*3.64,.837),.142*Scale,.727*Scale,"rubber");
    }
    G.Cylinder(At(0,.27,4.),.073*Scale,2.0*Scale,"metal");
    Part(0,.28,4.52,1.42,.38,.24,"steel");
    G.Cylinder(At(0,.27,5.05),.131*Scale,.233*Scale,"light");
}
} // namespace ScenarioBankDetail

void BuildStudioBanks(FStudioGeometry& G, const FStudioParams& P)
{
    using namespace ScenarioBankDetail;
    const double Bank=P.WaterWidth*.5;
    for (int32 Side : {-1,1})
    {
        G.Box(FVector(Side*(Bank+630),0,-2), FVector(1260,2400,10),"grass");
        RiverWall(G,Bank,Side,P.Seed,P.Task==2);
        Boulevard(G,P,Side);
        ParkAndSites(G,P,Side);
        if (P.Task!=1) MooredLaunch(G,Side*Bank*.36,Side*74.,P.WaterLevel,Side,false);
        if (P.Task==2)
        {
            for (int32 K : {-5,-3,-1,1,3,5})
            {
                const double Y=K*54.;
                const double Z=P.WaterLevel;
                G.Box(FVector(Side*(Bank-7.32),Y,Z+.674),FVector(14.48,3.15,.53),"wood");
                for (double Offset : {-1.16,1.16})
                    G.Box({Side*(Bank-7.32),Y+Offset,Z+.06},{14.24,.73,.86},"rubber");
                G.Beam({Side*(Bank+.31),Y,3.29},{Side*(Bank-5.31),Y,Z+1.02},1.15,.15,"cladding");
                for (int32 Berth=1; Berth<=3; ++Berth)
                {
                    const double X=Side*(Bank-4.04*Berth);
                    G.Cylinder(FVector(X,Y+1.33,Z+.49),.18,2.12,"wood");
                    MooredLaunch(G,X,Y-4.62,Z,1,true);
                }
            }
        }
    }
    for (const FStudioObject& O : P.Objects)
    {
        if (O.Kind==TEXT("building")) Building(G,O);
        else if (O.Kind==TEXT("tree")) Tree(G,O,P.Seed);
        else if (O.Kind==TEXT("obstacle")) Lamp(G,O);
    }
}

void BuildStudioAircraft(FStudioGeometry& G,const FStudioObject& O)
{
    ScenarioBankDetail::DisplayAircraft(G,O);
}
