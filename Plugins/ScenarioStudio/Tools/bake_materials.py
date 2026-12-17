"""Material source recipe for a temporary UE 5.8 project. Writes only to /ScenarioStudio."""
import unreal as u
from pathlib import Path
root = Path(u.Paths.project_dir()).resolve()
dst = '/ScenarioStudio/Materials'
tools = u.AssetToolsHelpers.get_asset_tools()
lib = u.MaterialEditingLibrary
u.EditorAssetLibrary.make_directory(dst)
def load_texture(source,name,compression=None):
    task=u.AssetImportTask()
    for key,val in dict(filename=str(root/'Textures'/(source+'.jpg')),destination_path=dst,destination_name='T_'+name,automated=True,replace_existing=True,save=True).items():
        task.set_editor_property(key,val)
    tools.import_asset_tasks([task])
    if not u.EditorAssetLibrary.does_asset_exist(dst+'/T_'+name):
        raise RuntimeError('texture import failed '+source)
    asset=u.load_asset(dst+'/T_'+name)
    if compression:
        asset.set_editor_property('srgb',False)
        asset.set_editor_property('compression_settings',compression)
    else:
        asset.set_editor_property('compression_settings',u.TextureCompressionSettings.TC_DEFAULT)
        asset.set_editor_property('srgb',True)
    u.EditorAssetLibrary.save_loaded_asset(asset,False)

for source, name in [('concrete_wall_004','Concrete'),('asphalt_02','Asphalt'),('aerial_grass_rock','Grass'),('rock_face_03','Rock'),('leaves_forest_ground','Leaves')]:
    load_texture(source,name)
    load_texture(source+'-nor_dx',name+'_N',u.TextureCompressionSettings.TC_NORMALMAP)
    load_texture(source+'-arm',name+'_ARM',u.TextureCompressionSettings.TC_MASKS)

def expr(kind,x,y,**props):
    n=lib.create_material_expression(mat,kind,x,y)
    for k,v in props.items(): n.set_editor_property(k,v)
    return n
def param(name,val,x,y):
    return expr(u.MaterialExpressionScalarParameter,x,y,parameter_name=name,default_value=val)
def link(a,b,pin,src=''):
    if not lib.connect_material_expressions(a,src,b,pin): raise RuntimeError('Link '+str(pin))
def prop(a,key,src=''):
    if not lib.connect_material_property(a,src,getattr(u.MaterialProperty,'MP_'+key)):raise RuntimeError(key)
def custom(x,y,code,inputs,otype):
    n=expr(u.MaterialExpressionCustom,x,y,code=code,output_type=getattr(u.CustomMaterialOutputType,'CMOT_FLOAT'+str(otype)))
    pins=[]
    for k in inputs:
        pin=u.CustomInput()
        pin.set_editor_property('input_name',k)
        pins.append(pin)
    n.set_editor_property('inputs',pins)
    for k,v in inputs.items():link(v,n,k)
    return n
for water in (False,True):
    name='M_StudioWater' if water else 'M_StudioSurface'
    mat=u.EditorAssetLibrary.load_asset(dst+'/'+name) if u.EditorAssetLibrary.does_asset_exist(dst+'/'+name) else tools.create_asset(name,dst,u.Material,u.MaterialFactoryNew())
    lib.delete_all_material_expressions(mat)
    mat.set_editor_property('used_with_instanced_static_meshes',True)
    world=expr(u.MaterialExpressionWorldPosition,-1750,220)
    color=expr(u.MaterialExpressionVectorParameter,-1070,-380,parameter_name='Tint',default_value=u.LinearColor(.6,.6,.6,1.0))
    rough=param('Rough',.78,-300,300)
    metal=param('Metal',0,-300,450)
    emit=expr(u.MaterialExpressionVectorParameter,-320,590,parameter_name='Glow',default_value=u.LinearColor(0.,0.,0.,1.))
    if water:prop(rough,'ROUGHNESS')
    prop(metal,'METALLIC')
    if water:
        prop(emit,'EMISSIVE_COLOR')
    else:
        lit=param('RoomLights',0,-1370,1060)
        emission=custom(-280,860,"""
if (Lighting<.5) return Hue.rgb;
// Stable office bays on each facade. Avoid a single glowing slab at dusk.
float3 cell=floor(WorldCoords.xyz/float3(340.,340.,340.));
float v=frac(sin(dot(cell,float3(15.51,72.83,13.63)))*42689.);
float2 uv=frac(WorldCoords.xy/340.);
float u=abs(Parameters.TangentToWorld[2].x)>.5?uv.y:uv.x;
float z=frac(WorldCoords.z/340.);
float mask=smoothstep(.02,.07,min(u,1.-u))*smoothstep(.10,.18,min(z,1.-z));
return Hue.rgb*(.035+mask*step(.62,v)*lerp(.6,3.2,v))*lerp(float3(.6,1.,1.45),float3(1.,.90,.7),v);
""",{'WorldCoords':world,'Lighting':lit,'Hue':emit},3)
        prop(emission,'EMISSIVE_COLOR')
    if water:
        wind=expr(u.MaterialExpressionVectorParameter,-1700,510,parameter_name='Flow',default_value=u.LinearColor(.12,0,0,1))
        bounds=expr(u.MaterialExpressionVectorParameter,-1780,810,parameter_name='Shore',default_value=u.LinearColor(50,12.75,0,1))
        clock=param('Phase',0,-1660,710)
        norm=custom(-650,50,"""
float2 p = float2(WorldCoords.xy)*0.01 - FlowVec.xy;
// Domain warping breaks the repeating crosshatch. Fade subpixel capillaries in the distance.
float footprint=max(length(ddx(p)),length(ddy(p)));
float nearWeight=1.-smoothstep(.06,.46,footprint);
float2 q = p*float2(1.2,1.9)+1.17*float2(sin(p.y*.45+p.x*.27)+sin(p.x*.71),cos(p.x*.47+p.y*.26)+sin(p.y*.41));
float f = sin(q.x*1.13+q.y*2.0+sin(q.x*.72));
float a = sin(q.y*7.02+2.0*f+sin(q.x*5.9+q.y));
float b = cos(q.x*3.1-q.y*4.2+1.8*f+cos(q.x*.46));
float c = cos(q.x*1.36+q.y*1.78+cos(q.y*.37));
float d = sin(q.x*2.34-q.y*1.12+sin(q.y*.64));
float amplitude = (.021+.049*min(FlowVec.z,1.8))*(.65+.35*nearWeight);
float2 cell=frac((WorldCoords.xy*.021))-0.5;
float2 tile=floor(WorldCoords.xy*.021);
float cycle=frac(Seconds*2.2+frac(sin(dot(tile,float2(12.9898,78.233)))*437.5453));
float rain=Edges.z*.29*exp(-28.*abs(length(cell)-cycle*.48))*(1.-cycle);
float2 micro = float2(a,b)*nearWeight;
float2 swell = float2(c*.72+sin(q.y*.51+f*.46)*.4,d*.74+cos(q.x*.67-c*.28)*.52);
return normalize(float3(amplitude*(micro+swell)+rain*cell*3.*nearWeight,1.));
""",{'WorldCoords':world,'FlowVec':wind,'Seconds':clock,'Edges':bounds},3)
        prop(norm,'NORMAL')
        river=custom(-630,-330,"""
float2 p = WorldCoords.xy*.01;
float2 pier = abs(float2(abs(p.x)-.76*Edges.x,p.y))-float2(4.,Edges.y);
float shore=min(Edges.x-abs(p.x),length(max(pier,0.)));
float2 q=p-FlowVec.xy;
float wav=sin(q.x*.813+sin(q.y*.74)+sin(q.x*.171)*2.5+q.y*.129);
float band=sin(q.y*1.72+q.x*.96+sin(q.x*.26)+wav*2.8);
float crest=saturate((wav+band)*.26+.42+Ripple.y);
float foam=saturate((1.3-shore+Ripple.x*3.+crest*.32)*.68);
float3 rgb=lerp(Albedo.rgb*.67,Albedo.rgb*1.17,crest);
rgb=lerp(rgb,float3(.022,.051,.039),.42*saturate(1.-shore*.14));
return rgb+saturate(foam*crest*crest)*.24;
""",{'WorldCoords':world,'Edges':bounds,'FlowVec':wind,'Seconds':clock,'Ripple':norm,'Albedo':color},3)
        prop(river,'BASE_COLOR')
    else:
        scale=param('Period',350,-1680,460)
        uv=custom(-1340,35,"""
float3 normal = abs(Parameters.TangentToWorld[2]);
float3 v = float3(WorldCoords.xyz) / max(PeriodCM,1.);
return (normal.z>.61) ? v.xy : float2(normal.x>normal.y ? v.y : v.x,-v.z);
""",{'WorldCoords':world,'PeriodCM':scale},2)
        tex=expr(u.MaterialExpressionTextureSampleParameter2D,-1020,50,parameter_name='Detail',texture=u.load_asset('/Engine/EngineResources/WhiteSquareTexture.WhiteSquareTexture'))
        link(uv,tex,'UVs')
        amt=param('Blend',0,-860,440)
        wet=param('Wet',0,-1350,720)
        level=param('WaterLevel',0,-1290,750)
        normal=expr(u.MaterialExpressionTextureSampleParameter2D,-960,600,parameter_name='Bump',texture=u.load_asset(dst+'/T_Concrete_N'),sampler_type=u.MaterialSamplerType.SAMPLERTYPE_NORMAL)
        arm=expr(u.MaterialExpressionTextureSampleParameter2D,-960,830,parameter_name='Masks',texture=u.load_asset(dst+'/T_Concrete_ARM'),sampler_type=u.MaterialSamplerType.SAMPLERTYPE_MASKS)
        link(uv,normal,'UVs')
        link(uv,arm,'UVs')
        prop(custom(-420,410,"""
float3 face = Parameters.TangentToWorld[2];
float3 N = abs(face);
float3 X = N.z>.61 ? float3(1,0,0) : (N.x>N.y ? float3(0,1,0) : float3(1,0,0));
float3 Y = N.z>.61 ? float3(0,1,0) : float3(0,0,-1);
float3 relief = (BumpTex.x*X+BumpTex.y*Y)*Str*1.28;
return normalize(float3(dot(relief,Parameters.TangentToWorld[0]),dot(relief,Parameters.TangentToWorld[1]),1.));
""",{'BumpTex':normal,'Str':amt},3),'NORMAL')
        prop(custom(-440,475,"""
float micro = saturate(BaseR+(MapRGB.g-.55)*.5*Str);
float pool = saturate(Moisture * (.92 + .65*(.5-MapRGB.g)));
return lerp(micro,.076,pool);
""",{'MapRGB':arm,'Str':amt,'BaseR':rough,'Moisture':wet},1),'ROUGHNESS')
        prop(custom(-440,470,"return lerp(1.,MapRGB.r,Str);",{'MapRGB':arm,'Str':amt},1),'AMBIENT_OCCLUSION')
        patina=param('Patina',0,-860,580)
        macro=custom(-1530,930,"""
float3 N=abs(Parameters.TangentToWorld[2]);
float3 w=WorldCoords.xyz*.01;
float2 st=N.z>.61?w.xy:float2(N.x>N.y?w.y:w.x,-w.z);
return st*float2(.156,.042)+float2(0.037,0.119);
""",{'WorldCoords':world},2)
        weather=expr(u.MaterialExpressionTextureSample,-1220,960,texture=u.load_asset(dst+'/T_Rock'))
        link(macro,weather,'UVs')
        tint=custom(-520,-100,"""
float3 sampleRGB = max(SurfaceTex.rgb,0.001);
float3 albedo = Albedo.rgb*lerp(float3(1,1,1),saturate((sampleRGB-.11)*1.4+.11)*3.5,Strength);
float m=dot(Weathering.rgb,float3(.28,.57,.15));
float stains=1.-.55*saturate(.94-m*3.5);
float tide=1.-smoothstep(.12,.81,WorldCoords.z*.01-Level-m*.62);
float3 aging=stains*lerp(float3(1,1,1),float3(.22,.35,.26),tide);
albedo*=lerp(float3(1,1,1),aging,WeatherStrength);
return min(albedo*(1.-.41*Moisture),float3(.96,.96,.96));
""",{'Albedo':color,'SurfaceTex':tex,'Strength':amt,'Weathering':weather,'WeatherStrength':patina,'WorldCoords':world,'Moisture':wet,'Level':level},3)
        prop(tint,'BASE_COLOR')
    lib.layout_material_expressions(mat)
    lib.recompile_material(mat)
    u.EditorAssetLibrary.save_loaded_asset(mat,False)
# A translucent layer viewed from below, over the native physical sky.
mat=tools.create_asset('M_StudioSky',dst,u.Material,u.MaterialFactoryNew())
mat.set_editor_property('used_with_instanced_static_meshes',True)
mat.set_editor_property('blend_mode',u.BlendMode.BLEND_TRANSLUCENT)
mat.set_editor_property('shading_model',u.MaterialShadingModel.MSM_UNLIT)
world=expr(u.MaterialExpressionWorldPosition,-1550,220)
motion=expr(u.MaterialExpressionVectorParameter,-1330,450,parameter_name='Motion',default_value=u.LinearColor(0,0,.4,1))
tint=expr(u.MaterialExpressionVectorParameter,-1350,30,parameter_name='SkyTint',default_value=u.LinearColor(.7,.8,.9,1))
layer=custom(-1020,260,"""
float2 x=(Pos.xy*.01-Offset.xy)*.0032;
float n=0., gain=.52;
[unroll] for(int k=0;k<6;++k){
    float2 i=floor(x), f=frac(x);f=f*f*(3.-2.*f);
    float4 p=dot(i,float2(127.1,311.7))+float4(0,127.1,311.7,438.8);
    float4 v=frac(sin(p)*43758.5453);
    n+=gain*lerp(lerp(v.x,v.y,f.x),lerp(v.z,v.w,f.x),f.y);
    x=mul(float2x2(1.62,1.26,-1.26,1.62),x);
    gain*=.51;
}
return n;
""",{'Pos':world,'Offset':motion},1)
prop(custom(-690,390,"return smoothstep(.58-Offset.z*.48,.82-Offset.z*.41,N)*.93;",{'N':layer,'Offset':motion},1),'OPACITY')
prop(custom(-690,-30,"return SkyColour.rgb*lerp(1.42,.42,NoiseValue);",{'SkyColour':tint,'NoiseValue':layer},3),'EMISSIVE_COLOR')
lib.layout_material_expressions(mat)
lib.recompile_material(mat)
u.EditorAssetLibrary.save_loaded_asset(mat,False)
u.log('STUDIO_MATERIALS_COMPLETE')
