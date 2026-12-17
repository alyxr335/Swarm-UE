#include "StudioGeometry.h"
#include "Math/UnrealMathUtility.h"

// The bridge uses the generator's east/north/up metres throughout. No components
// or assets are created here: G batches the primitives and owns their lifetime.
namespace
{
struct FStudioSpan
{
    const double Level;
    const double Width;
    const double Station;
    const double TowerRise;
    const double HalfLength;
    const double Run;
    const double BankRoadEdge;
    const double Depth;
    const double WaterLine;
    const int32 Lanes;

    explicit FStudioSpan(const FStudioParams& P)
        : Level(P.BridgeHeight), Width(P.BridgeWidth), Station(P.WaterWidth * .38),
          TowerRise(Station * .63 + 20.), HalfLength(2. * Station + 20.),
          Run((Level - 3.) * 5.), BankRoadEdge(P.WaterWidth * .5 + 12. + P.RoadWidth),
          Depth(FMath::Min(2.52, (Level - 3.) * .25)), WaterLine(P.WaterLevel),
          Lanes(Width >= 26. ? 3 : (Width >= 18. ? 2 : 1))
    {}

    double LaneY(const double Index) const
    {
        return .39 + (Width * .39 - .39) * Index / Lanes;
    }

    double RoadZ(const double AbsX) const
    {
        return FMath::Lerp(Level, 3.15, FMath::Clamp((AbsX - HalfLength) / Run, 0., 1.));
    }
};

// A small stencil in the face plane. Index 6 is the letter P on the pier ID.
void PierStencil(FStudioGeometry& G, const FVector& C, double Side, int32 Digit, double H, const char* Paint)
{
    constexpr uint8 Masks[] = {0x3f,0x06,0x5b,0x4f,0x66,0x6d,0x73};
    constexpr double SX[] = {0,.22,.22,0,-.22,-.22,0};
    constexpr double SZ[] = {.442,.22,-.22,-.442,-.22,.22,0};
    for (int32 K = 0; K < 7; ++K)
    {
        if (!(Masks[Digit] & (1 << K))) continue;
        const bool bVertical = K%3 != 0;
        G.Box(C+FVector(-Side*H*SX[K],0,H*SZ[K]),
              {H*(bVertical?.102:.54),.006,H*(bVertical?.356:.11)},Paint);
    }
}

void FaceBolt(FStudioGeometry& G, FVector C, double Side, double Radius, bool bStained=false)
{
    const FVector N(0,Side,0);
    G.Rod(C-N*.004,C+N*.011,Radius*1.46,bStained?"rust":"joint");
    G.Rod(C+N*.009,C+N*.032,Radius,"bolt");
}

void AddPierPlate(FStudioGeometry& G, const double X, const double Y, const double Z, const double Side)
{
    G.Box({X,Y,Z}, {1.32,.055,.98}, "bolt");
    G.Box({X,Y+Side*.033,Z}, {1.255,.024,.913}, "navy");
    const double Face = Y + Side * .045;
    const double Right = -Side;
    G.Box({X,Face+Side*.003,Z+.34},{.91,.006,.044},"orange");
    PierStencil(G,{X-.369*Right,Face+Side*.003,Z-.02},Side,6,.49,"marking");
    PierStencil(G,{X,Face+Side*.003,Z-.02},Side,0,.49,"marking");
    PierStencil(G,{X+(X<0.?.31:.369)*Right,Face+Side*.003,Z-.02},Side,X<0.?1:2,.49,"marking");
    for (const double D : {-1.,1.})
        for (const double H : {-1.,1.})
            FaceBolt(G,{X+D*.56,Face,Z+H*.386},Side,.022);
}

// Fixed datum scale at the OUTSIDE of the whole stepped footing. It crosses
// the water plane even at the lowest and highest selectable river levels.
void AddRiverGauge(FStudioGeometry& G,double X,double Y,double Side)
{
    const double Face = Y+Side*1.885;
    G.Box({X,Face-Side*.045,1.50},{.485,.09,4.22},"metal");
    G.Box({X,Face+Side*.006,1.50},{.445,.012,4.17},"marking");
    for (double H : {.67,1.49,2.38,3.51})
    {
        const double D = H<.8 ? 1.75 : (H<1.6 ? 1.475 : 1.35);
        G.Box({X,Y+Side*(D+1.81)*.5,H},{.18,1.82-D,.084},"metal");
    }
    for (int32 I=-5; I<=35; ++I)
    {
        const bool bMajor = I%5==0;
        const double L = bMajor ? .154 : ((I%2==0) ? .112 : .064);
        G.Box({X-Side*(.22-L*.5),Face+Side*.015,.1*I},
              {L,.006,bMajor?.035:.022},(I%10+10)%10>=5 ? "red" : "navy");
        if (!bMajor || I<0) continue;
        const double Y0 = Face+Side*.015;
        PierStencil(G,{X+Side*.143,Y0,.1*I},Side,I/10,.147,"navy");
        G.Box({X+Side*.086,Y0,.1*I-.061},{.018,.006,.018},"navy");
        PierStencil(G,{X+Side*.023,Y0,.1*I},Side,I%10==0?0:5,.147,"navy");
    }
}

void PierFinish(FStudioGeometry& G,const FStudioSpan& B,double X,double Y,double Side,double Top)
{
    const double Face = Y+Side*1.35;
    // Form-tie recesses align with cast lifts, staggered staining only near
    // exposed fixings. Do not move the markings when the water level changes.
    for (double H=3.62; H<Top-.30; H+=2.8)
    {
        G.Box({X,Y,H},{3.909,2.709,.017},"joint");
        for (const double DX : {-1.34,-.67,.67,1.34})
            G.Rod({X+DX,Face,H+.22},{X+DX,Face+Side*.008,H+.22},.028,"grime");
        for (double DX : {-1.,1.})
            for (double DY : {-.78,.78})
                G.Rod({X+DX*1.95,Y+DY,H+.22},{X+DX*1.959,Y+DY,H+.22},.028,"grime");
    }
    G.Box({X,Y,1.68},{4.312,2.963,.064},"weathered");
    G.Box({X,Y,1.16},{4.316,2.964,.055},"grime");
    const double Wet = B.WaterLine;
    const double D = Wet < .80 ? 1.75 : (Wet < 1.11 ? 1.525 : 1.475);
    const double Length = Wet < .80 ? 8. : (Wet < 1.11 ? 7.1 : 4.3);
    const double Edge = Wet < .80 ? .82 : (Wet < 1.11 ? 1.13 : 1.67);
    for (int32 I=0; I<17; ++I)
    {
        const double Height=FMath::Min(Edge-Wet+.02,.047+.012*((I*23+I*I*7)%11));
        const double DX=Length*((I+.5)/17.-.5);
        G.Box({X+DX,Y+Side*(D+.005),Wet+Height*.5-.02},{Length/17.,.012,Height},I%6?"grime":"moss");
    }
}

void AddDrain(FStudioGeometry& G,double X,double Y,double Side,double Z,double W)
{
    const double PX=X+1.53;
    const double PY=Y+Side*1.74;
    G.Cylinder({PX,PY,(Z+1.8)*.5}, .102,Z-2.4,"metal");
    for (double H = 3.25; H < Z-.78; H+=2.55)
    {
        G.Cylinder({PX,PY,H}, .126,.104,"bolt");
        G.Box({PX,PY-Side*.18,H}, {.10,.39,.077},"metal");
        G.Box({PX,Y+Side*1.37,H}, {.36,.046,.26},"metal");
        for (double DX : {-.116,.116})
            FaceBolt(G,{PX+DX,Y+Side*1.393,H},Side,.024,DX<0. && H<4.);
    }
    G.Box({PX-.118,Y+Side*1.356,3.12},{.031,.013,.063},"rust");
    G.Box({PX-.118,Y+Side*1.385,3.04},{.024,.012,.118},"rust");
    G.Cylinder({PX,PY,2.19},.128,.101,"bolt");
    G.Cylinder({PX,PY,2.14},.13,.021,"rust");
    for (const double Dir : {-1.,1.})
    {
        const double Start = Dir<0. ? 2.10 : Z-.30;
        FVector Prev(PX,PY,Start);
        for (int32 I=1; I<=6; ++I)
        {
            const double A=I*UE_DOUBLE_PI/12.;
            const FVector Next(PX,PY-Side*Dir*.34*(1.-FMath::Cos(A)),Start+Dir*.34*FMath::Sin(A));
            const FVector Margin=(Next-Prev).GetSafeNormal()*.014;
            G.Rod(Prev-Margin,Next+Margin,.102,"metal");
            Prev=Next;
        }
        const FVector End(PX,Dir<0. ? PY+Side*.69 : Side*W*.48,Prev.Z);
        G.Rod(Prev,End,.102,"metal");
        if (Dir<0.)
        {
            const FVector N(0,Side,0);
            G.Rod(End-N*.06,End+N*.01,.117,"bolt");
            G.Rod(End,End+N*.014,.088,"rubber");
        }
    }
}

void AddTower(FStudioGeometry& G, const FStudioSpan& B, const double X)
{
    const double Z = B.Level;
    const double W = B.Width;
    const double Rise = B.TowerRise;
    const double Leg = W * .5 + 1.;
    const double Soffit = Z - B.Depth;
    const double CapHeight = FMath::Min(1.65, (Soffit-2.2)*.27);
    const double CapTop = Soffit - .54;

    // Stepped cast foundation and a tidal gauge visible from the inspection view.
    G.Box({X,0,.10}, {8.,W+5.5,1.44}, "concrete");
    G.Box({X,0,.46}, {8.035,W+5.535,.13}, "dark");
    G.Box({X,0,.96}, {7.10,W+5.05,.34}, "concrete");
    G.Box({X,0,CapTop-CapHeight*.5}, {4.75,W+5.15,CapHeight}, "concrete");
    G.Box({X,0,CapTop-.09}, {4.80,W+5.2,.18}, "metal");

    // Independent bearings beneath the five longitudinal box girders.
    for (int32 J = -2; J <= 2; ++J)
    {
        const double Y = J * W * .18;
        G.Box({X,Y,CapTop+.095}, {1.65,1.20,.19}, "concrete");
        G.Box({X,Y,CapTop+.24}, {1.42,1.08,.10}, "metal");
        G.Box({X,Y,CapTop+.37}, {1.04,.89,.16}, "rubber");
        G.Box({X,Y,CapTop+.502}, {1.52,1.16,.104}, "steel");
        for (const double DX : {-1.,1.})
            for (const double DY : {-1.,1.})
                G.Cylinder({X+DX*.62,Y+DY*.42,CapTop+.33}, .045,.09,"dark");
    }

    G.Box({X,0,Z+.6*Rise}, {2.55,Leg*1.14,2.1}, "steel");
    G.Box({X,0,Z+.6*Rise-.95}, {2.59,Leg*1.15,.28}, "metal");
    G.Box({X,0,Z+Rise-.56}, {2.94,Leg*.49,1.67}, "steel");
    for (const double Side : {-1.,1.})
    {
        const double Y = Side * Leg;
        G.Box({X,Y,(Z+1.)*.5}, {3.9,2.7,Z-1.}, "concrete");
        G.Box({X,Y,1.41}, {4.3,2.95,.58}, "concrete");
        for (int32 I = 0; I != 4; ++I)
            G.Box({X,Y,1.875+.35*I}, {3.96,2.76,.347}, (I & 1) ? "marking" : "orange");
        AddRiverGauge(G,X-.96,Y,Side);
        PierFinish(G,B,X,Y,Side,CapTop-CapHeight);
        AddPierPlate(G,X,Y+Side*1.368,FMath::Min(5.5,CapTop-CapHeight-.78),Side);
        AddDrain(G,X,Y,Side,Z,W);
        G.Box({X,Y,Z-.90}, {4.05,2.88,1.22}, "metal");

        auto LegPoint = [X,Y,Z,Rise](const double T) -> FVector
        {
            return {X,Y*(1.-.8*T),Z+Rise*T};
        };
        G.Beam(LegPoint(-.012), LegPoint(1.034), 3.25,2.25,"steel");
        for (const double Face : {-1.,1.})
        {
            const FVector RibOffset(Face*1.633,0,0);
            G.Beam(LegPoint(.05)+RibOffset,LegPoint(.965)+RibOffset,.08,.39,"metal");
        }
        G.Beam(LegPoint(.981), LegPoint(1.015), 3.32,2.32,"orange");
        G.Beam(LegPoint(1.023), LegPoint(1.041), 3.37,2.35,"orange");
        const FVector Beacon = LegPoint(1.041);
        G.Cylinder(Beacon+FVector(0,0,.21),.23,.52,"metal");
        G.Cylinder(Beacon+FVector(0,0,.59),.158,.24,"red");
        G.Cylinder(Beacon+FVector(0,0,.75),.13,.09,"light");

        // Fan stays, a protective sheath at the lower socket and a ferrule at the tower.
        for (const double Dir : {-1.,1.})
        {
            for (int32 I = 0; I < 10; ++I)
            {
                const double T = I / 9.;
                const FVector Top = LegPoint(.48 + .465*T) + FVector(Dir*1.59,0,0);
                const FVector Foot(X + Dir * (7.+T*(B.Station-8.)), Side*W*.466, Z+.59);
                const FVector Axis = (Top-Foot).GetSafeNormal();
                G.Rod(Foot,Top,.096,"marking");
                G.Rod(Foot,Foot+Axis*1.54,.154,"metal");
                G.Rod(Foot+Axis*1.30,Foot+Axis*1.45,.17,"orange");
                G.Rod(Top-Axis*.64,Top+Axis*.085,.176,"metal");
                G.Box(Foot-FVector(0,0,.18), {.73,.52,.61},"metal");
                G.Box(Foot-FVector(0,0,.29), {.79,.58,.15},"dark");
            }
        }
    }
}

void AddRoadVehicle(FStudioGeometry& G, const double X, const double Y, const double RoadZ,
                    const double Forward, const char* Colour, const bool Van)
{
    auto Part = [&](const double DX, const double DY, const double DZ, const double Length,
                    const double Width, const double Height, const char* Surface)
    {
        G.Box({X+DX*Forward,Y+DY,RoadZ+DZ},{Length,Width,Height},Surface);
    };
    Part(0,0,.51,4.32,1.72,.41,"dark");
    Part(0,0,.86,4.50,1.85,.57,Colour);
    Part(-.18,0,1.28,2.70,1.72,.49,"glass");
    Part(-.19,0,1.55,2.47,1.73,.106,Colour);
    Part(-.12,0,1.31,.115,1.75,.49,"dark");
    Part(2.26,0,.79,.04,.76,.20,"dark");
    Part(-2.26,0,.72,.04,.48,.14,"marking");
    for (const double S : {-1.,1.})
    {
        Part(2.26,S*.67,.875,.046,.37,.17,"light");
        Part(-2.26,S*.67,.91,.046,.34,.20,"red");
        Part(.77,S*.958,1.22,.17,.24,.134,"dark");
        for (const double Axle : {-1.44,1.44})
        {
            G.Rod({X+Axle,Y+.748*S,RoadZ+.356},{X+Axle,Y+.969*S,RoadZ+.356},.349,"rubber");
            G.Rod({X+Axle,Y+.968*S,RoadZ+.356},{X+Axle,Y+.98*S,RoadZ+.356},.21,"metal");
        }
    }
    if (Van)
    {
        Part(-.99,0,1.45,2.52,1.89,1.57,"steel");
        Part(-2.27,0,1.59,.05,.033,1.23,"metal");
        Part(-.98,0,2.24,2.54,1.91,.055,"metal");
    }
}

// Beam axes follow the slope. Offset the beam centre below the intended road
// surface so even steep preview settings meet the flat deck and road exactly.
void AddApproach(FStudioGeometry& G, const FStudioSpan& B, const double Side)
{
    const double W = B.Width;
    const double X0 = B.HalfLength;
    const double X1 = X0 + B.Run;
    const double X2 = FMath::Max(480., X1 + 216.);
    const double Drop = B.Level - 3.15;
    const double SlopeLength = FMath::Sqrt(B.Run*B.Run+Drop*Drop);
    const FVector Normal(Side*Drop/SlopeLength,0,B.Run/SlopeLength);
    auto Slope = [&](const double Y, const double Top, const double Width,
                     const double Thickness, const char* Surface)
    {
        const FVector Offset = Normal * (Top - Thickness*.5);
        G.Beam(FVector(Side*X0,Y,B.Level)+Offset, FVector(Side*X1,Y,3.15)+Offset,Width,Thickness,Surface);
    };
    auto Road = [&](const double Y, const double Top, const double Width, const double Thickness,
                    const char* Surface)
    {
        Slope(Y,Top,Width,Thickness,Surface);
        G.Box({Side*(X1+X2)*.5,Y,3.15+Top-Thickness*.5}, {X2-X1,Width,Thickness},Surface);
    };
    Road(0.,0.,W,.21,"asphalt");
    Slope(0.,-.20,W-.12,.91,"concrete");
    Slope(0.,-.99,W*.7,.39,"metal");
    Road(0.,.28,.33,.30,"concrete");
    for (const double S : {-1.,1.})
    {
        Slope(.47*W*S,.56,.58,.62,"concrete");
        Slope(.47*W*S,.68,.24,.18,"metal");
        Road(S*.30,.025,.119,.022,"orange");
        Road(S*W*.39,.021,.135,.024,"marking");
        for (int32 I = 1; I < B.Lanes; ++I)
        {
            const double Y = S*B.LaneY(I);
            for (double X = X0 + 1.8; X < X2-3.2; X += 8.)
                G.Beam({Side*X,Y,B.RoadZ(X)+.018}, {Side*(X+3.),Y,B.RoadZ(X+3.)+.018}, .129,.02,"marking");
        }
    }

    // Place approach piers outside both riverside carriageways at every width.
    for (double X = B.BankRoadEdge+4.; X < X1-13.; X += 20.)
    {
        const double Top = B.RoadZ(X) - (X < X0 ? B.Depth : 1.3);
        if (Top <= 4.45) continue;
        G.Box({X*Side,0,Top-.34},{2.38,W*.79,.93},"concrete");
        for (const double D : {-1.,1.})
        {
            G.Box({X*Side,D*W*.24,(Top+2.44)*.5},{2.02,2.31,Top-3.56},"concrete");
            G.Box({X*Side,D*W*.24,3.15},{2.58,2.97,.34},"metal");
        }
    }
    // Close the embankment under the last section instead of leaving a gap.
    for (int32 I = 0; I < 13; ++I)
    {
        const double X = X1 - 13. + I + .5;
        const double H = FMath::Max(.12,B.RoadZ(X)-3.3);
        G.Box({X*Side,0,2.97+H*.5},{1.,W-.39,H},"concrete");
    }
}
}

void BuildStudioBridge(FStudioGeometry& G, const FStudioParams& P)
{
    const FStudioSpan B(P);
    const double L = B.HalfLength;
    const double W = B.Width;
    const double Z = B.Level;
    G.Box({0,0,Z-.10}, {L*2.,W,.20},"asphalt");
    G.Box({0,0,Z-.44}, {L*2.,W-.16,.5},"concrete");
    G.Box({0,0,Z+.134}, {L*2.,.33,.288},"concrete");
    G.Box({0,0,Z+.302}, {L*2.,.26,.077},"metal");

    // Steel webs, flanges, cross diaphragms and transverse stiffeners.
    const double WebHeight = B.Depth-.75;
    for (int32 J = -2; J <= 2; ++J)
    {
        const double Y = .18*W*J;
        G.Box({0,Y,Z-.66-WebHeight*.5},{L*2.,.48,WebHeight},"metal");
        G.Box({0,Y,Z-B.Depth+.065},{L*2.,.96,.13},"navy");
    }
    const int32 Bays = FMath::CeilToInt32(2.*L / 7.);
    for (int32 J = 0; J < Bays; ++J)
    {
        const double X = L*((J+.5)*2./Bays-1.);
        G.Box({X,0,Z-.68-WebHeight*.33},{.255,W*.91,WebHeight*.68},"metal");
        G.Box({X,0,Z-.69-WebHeight*.65},{.43,W*.92,.078},"navy");
        for (const double S : {-1.,1.})
        {
            G.Box({X,S*(.36*W+.245),Z-.65-WebHeight*.5},{.34,.099,WebHeight},"steel");
            G.Beam({X,S*.36*W,Z-B.Depth+.16},{X,S*.475*W,Z-.57},.16,.20,"metal");
            if (J%3!=1) continue;
            // Splices are between diaphragms. The centre seam, cover plate
            // and flange bolts remain readable from below the outside girder.
            const double SX = X + L/Bays;
            const double SY = S*(.36*W+.267);
            const double SZ = Z-.67-WebHeight*.49;
            G.Box({SX,SY,SZ},{.79,.06,.76*WebHeight},"steel");
            G.Box({SX,SY+S*.031,SZ},{.023,.008,.76*WebHeight},"joint");
            G.Box({SX,S*W*.36,Z-B.Depth-.021},{.91,.92,.048},"metal");
            for (const double DX : {-.30,-.135,.135,.30})
            {
                for (const double H : {-.26,0.,.26})
                {
                    const bool bStain = DX<-.20 && H<0. && J%9==1;
                    FaceBolt(G,{SX+DX,SY+S*.03,SZ+H*WebHeight},S,.032,bStain);
                    if (bStain)
                        G.Box({SX+DX,SY+S*.033,SZ-.32*WebHeight},{.029,.011,.115*WebHeight},"rust");
                }
                for (const double DY : {-.31,.31})
                    G.Cylinder({SX+DX,S*W*.36+DY,Z-B.Depth-.061},.037,.042,"bolt");
            }
        }
    }
    for (const double S : {-1.,1.})
    {
        AddTower(G,B,S*B.Station);
        AddApproach(G,B,S);
        G.Box({0,S*.46*W,Z+.092},{L*2.,.08*W,.197},"concrete");
        G.Box({0,S*(W*.5-.12),Z-.455},{L*2.,.26,.94},"steel");
        G.Box({0,S*(W*.5-.10),Z-.83},{L*2.,.28,.105},"navy");
        G.Box({0,S*(W*.5+.032),Z-.38},{L*2.,.065,.108},"railLight");
        G.Box({0,S*.39*W,Z+.012},{2.*L,.135,.022},"marking");
        G.Box({0,S*.30,Z+.012},{2.*L,.119,.022},"orange");

        const double RailY = S*(W*.5-.135);
        const int32 Sections = FMath::CeilToInt32(L*2./3.12);
        for (int32 I = 0; I <= Sections; ++I)
        {
            const double X = L*(2.*I/Sections-1.);
            G.Box({X,RailY,Z+.72}, {.102,.103,1.13},"metal");
            G.Box({X,RailY,Z+.216},{.285,.221,.058},"bolt");
            if ((I%4)==0)
            {
                G.Box({X,RailY+S*.07,Z+.88},{.15,.054,.27},"joint");
                G.Box({X,RailY+S*.10,Z+.88},{.111,.017,.228},"orange");
                G.Box({X,RailY,Z+1.255},{.27,.126,.137},"metal");
                G.Box({X,S*(W*.5+.022),Z-.58},{.022,.034,.38},"joint");
                for (double DX : {-.096,.096})
                    G.Cylinder({X+DX,RailY,Z+.26},.023,.036,"metal");
            }
        }
        for (const double H : {.57,.86,1.255})
            G.Box({0,RailY,Z+H}, {L*2.,.105,H > 1.0 ? .123 : .067},"steel");
        for (int32 Lane = 1; Lane < B.Lanes; ++Lane)
        {
            for (double X = -L + 3.; X < L - 1.6; X+=8.)
                G.Box({X,S*B.LaneY(Lane),Z+.011}, {3.,.13,.02},"marking");
        }
        for (const double Joint : {L-.42,B.Station})
        {
            G.Box({S*Joint,0,Z+.017},{.20,.84*W,.018},"rubber");
            for (const double Offset : {-1.,1.})
                G.Box({S*Joint+Offset*.12,0,Z+.025},{.05,.84*W,.03},"metal");
        }

        // Lighting is visual only. Keep poles outside both cable fans.
        for (const double Offset : {6.,18.})
        {
            const double X = S*(L-Offset);
            for (const double D : {-1.,1.})
            {
                const double Y = D*W*.432;
                G.Cylinder({X,Y,Z+4.41},.105,8.6,"metal");
                G.Cylinder({X,Y,Z+.72},.173,1.19,"dark");
                G.Rod({X,Y,Z+8.28},{X,Y-D*2.47,Z+9.05},.078,"metal");
                G.Box({X,Y-D*2.61,Z+9.06},{.43,1.18,.20},"metal");
                G.Box({X,Y-D*2.66,Z+8.95},{.355,1.01,.073},"light");
            }
        }
        constexpr const char* Colours[] = {"steel","navy","metal","red","marking","navy","steel"};
        for (int32 I = 0; I < 7; ++I)
        {
            const double X = (-.83+((I*5+(S > 0.0 ? 2 : 0))%7)*.26)*L;
            AddRoadVehicle(G,X,S*B.LaneY((I%B.Lanes)+.5),Z,-S,Colours[I],I==6);
        }
    }
}
