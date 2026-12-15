"""Run with UnrealEditor-Cmd -run=pythonscript -script=this_file."""
import unreal
from pathlib import Path

root = Path(unreal.Paths.project_dir()).resolve()
folder = '/Game/SwarmCC'
unreal.EditorAssetLibrary.make_directory(folder)
tools = unreal.AssetToolsHelpers.get_asset_tools()

task = unreal.AssetImportTask()
task.set_editor_property('filename',str(root/'Data/terrain.jpg'))
task.set_editor_property('destination_path',folder)
task.set_editor_property('destination_name','T_Terrain')
task.set_editor_property('automated',True)
task.set_editor_property('replace_existing',True)
task.set_editor_property('save',True)
tools.import_asset_tasks([task])
texture = unreal.load_asset(folder+'/T_Terrain')
if not texture:
    raise RuntimeError('Terrain texture import failed')
texture.set_editor_property('max_texture_size',4096)
texture.set_editor_property('lod_bias',0)
texture.set_editor_property('never_stream',True)

def material(name):
    existing=unreal.load_asset(folder+'/'+name)
    if existing:
        return existing
    return tools.create_asset(name,folder,unreal.Material,unreal.MaterialFactoryNew())

terrain=material('M_Terrain')
unreal.MaterialEditingLibrary.delete_all_material_expressions(terrain)
sampler=unreal.MaterialEditingLibrary.create_material_expression(terrain,unreal.MaterialExpressionTextureSampleParameter2D,-400,0)
sampler.set_editor_property('parameter_name','TerrainTexture')
sampler.set_editor_property('texture',texture)
unreal.MaterialEditingLibrary.connect_material_property(sampler,'RGB',unreal.MaterialProperty.MP_BASE_COLOR)
# Repeating CC0 surface detail improves near-field rendering, not geographic resolution.
# The satellite colour and DEM remain the geographic source of truth.
detail_file=root/'Data/terrain-upgrade/sand-detail.jpg'
if detail_file.exists():
    detail_task=unreal.AssetImportTask()
    for key,value in {'filename':str(detail_file),'destination_path':folder,'destination_name':'T_SandDetail','automated':True,'replace_existing':True,'save':True}.items():
        detail_task.set_editor_property(key,value)
    tools.import_asset_tasks([detail_task])
    detail_texture=unreal.load_asset(folder+'/T_SandDetail')
    detail_texture.set_editor_property('max_texture_size',2048)
    detail_texture.set_editor_property('lod_bias',0)
    detail_texture.set_editor_property('never_stream',True)
    lib=unreal.MaterialEditingLibrary
    def expression(kind,x,y):
        return lib.create_material_expression(terrain,kind,x,y)
    def scalar(value,x,y):
        item=expression(unreal.MaterialExpressionConstant,x,y)
        item.set_editor_property('r',value)
        return item
    def wire(source,output,target,input_name):
        # UE's unnamed first pins use an empty string, not the C++ property 'Input'.
        pin='' if input_name=='Input' else input_name
        if not lib.connect_material_expressions(source,output,target,pin):
            raise RuntimeError('Material graph connection failed: '+input_name)
    world=expression(unreal.MaterialExpressionWorldPosition,-1500,-500)
    xy=expression(unreal.MaterialExpressionComponentMask,-1300,-500)
    xy.set_editor_property('r',True);xy.set_editor_property('g',True)
    wire(world,'',xy,'Input')
    uvscale=expression(unreal.MaterialExpressionMultiply,-1100,-500)
    wire(xy,'',uvscale,'A');wire(scalar(1/3000.,-1300,-350),'',uvscale,'B')
    detail=expression(unreal.MaterialExpressionTextureSampleParameter2D,-850,-500)
    detail.set_editor_property('parameter_name','SandSurfaceDetail')
    detail.set_editor_property('texture',detail_texture)
    wire(uvscale,'',detail,'UVs')
    grey=expression(unreal.MaterialExpressionDesaturation,-600,-500)
    wire(detail,'RGB',grey,'Input');wire(scalar(1,-800,-300),'',grey,'Fraction')
    gain=expression(unreal.MaterialExpressionMultiply,-400,-500)
    wire(grey,'',gain,'A');wire(scalar(3.0,-600,-300),'',gain,'B')
    bias=expression(unreal.MaterialExpressionAdd,-200,-500)
    wire(gain,'',bias,'A');wire(scalar(.25,-400,-300),'',bias,'B')
    modulated=expression(unreal.MaterialExpressionMultiply,0,-400)
    wire(sampler,'RGB',modulated,'A');wire(bias,'',modulated,'B')
    depth=expression(unreal.MaterialExpressionPixelDepth,-1100,-1000)
    distance=expression(unreal.MaterialExpressionMultiply,-900,-1000)
    wire(depth,'',distance,'A');wire(scalar(1/90000.,-1100,-850),'',distance,'B')
    clamp=expression(unreal.MaterialExpressionSaturate,-700,-1000)
    wire(distance,'',clamp,'Input')
    near=expression(unreal.MaterialExpressionOneMinus,-500,-1000)
    wire(clamp,'',near,'Input')
    blend=expression(unreal.MaterialExpressionLinearInterpolate,250,-200)
    wire(sampler,'RGB',blend,'A');wire(modulated,'',blend,'B');wire(near,'',blend,'Alpha')
    lib.connect_material_property(blend,'',unreal.MaterialProperty.MP_BASE_COLOR)
    normal_file=root/'Data/terrain-upgrade/sand-normal.jpg'
    if normal_file.exists():
        normal_task=unreal.AssetImportTask()
        for key,value in {'filename':str(normal_file),'destination_path':folder,'destination_name':'T_SandNormal','automated':True,'replace_existing':True,'save':True}.items():
            normal_task.set_editor_property(key,value)
        tools.import_asset_tasks([normal_task])
        normal_texture=unreal.load_asset(folder+'/T_SandNormal')
        normal_texture.set_editor_property('compression_settings',unreal.TextureCompressionSettings.TC_NORMALMAP)
        normal_texture.set_editor_property('srgb',False)
        normal_texture.set_editor_property('max_texture_size',2048)
        normal_texture.set_editor_property('never_stream',True)
        normal=expression(unreal.MaterialExpressionTextureSampleParameter2D,-850,-1400)
        normal.set_editor_property('parameter_name','SandNormal')
        normal.set_editor_property('texture',normal_texture)
        normal.set_editor_property('sampler_type',unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL)
        wire(uvscale,'',normal,'UVs')
        flat=expression(unreal.MaterialExpressionConstant3Vector,-400,-1400)
        flat.set_editor_property('constant',unreal.LinearColor(0,0,1,1))
        normal_weight=expression(unreal.MaterialExpressionMultiply,-250,-1100)
        wire(near,'',normal_weight,'A');wire(scalar(.65,-450,-1200),'',normal_weight,'B')
        normal_blend=expression(unreal.MaterialExpressionLinearInterpolate,0,-1300)
        wire(flat,'',normal_blend,'A');wire(normal,'RGB',normal_blend,'B');wire(normal_weight,'',normal_blend,'Alpha')
        lib.connect_material_property(normal_blend,'',unreal.MaterialProperty.MP_NORMAL)
rough=unreal.MaterialEditingLibrary.create_material_expression(terrain,unreal.MaterialExpressionConstant,-400,180)
rough.set_editor_property('r',1.0)
unreal.MaterialEditingLibrary.connect_material_property(rough,'',unreal.MaterialProperty.MP_ROUGHNESS)
unreal.MaterialEditingLibrary.recompile_material(terrain)

node=material('M_Node')
unreal.MaterialEditingLibrary.delete_all_material_expressions(node)
tint=unreal.MaterialEditingLibrary.create_material_expression(node,unreal.MaterialExpressionVectorParameter,-300,0)
tint.set_editor_property('parameter_name','Tint')
tint.set_editor_property('default_value',unreal.LinearColor(.08,.18,.22,1))
unreal.MaterialEditingLibrary.connect_material_property(tint,'',unreal.MaterialProperty.MP_BASE_COLOR)
unreal.MaterialEditingLibrary.recompile_material(node)
unreal.EditorAssetLibrary.save_directory(folder,only_if_is_dirty=False,recursive=True)

map_path=folder+'/Map'
world=(unreal.EditorLoadingAndSavingUtils.load_map(map_path)
       if unreal.EditorAssetLibrary.does_asset_exist(map_path)
       else unreal.EditorLoadingAndSavingUtils.new_blank_map(False))
sub=unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
def scene_actor(kind,position,rotation=unreal.Rotator()):
    existing=next((a for a in sub.get_all_level_actors() if isinstance(a,kind)),None)
    return existing or sub.spawn_actor_from_class(kind,position,rotation)
sun=scene_actor(unreal.DirectionalLight,unreal.Vector(0,0,400000),unreal.Rotator(-35,-35,0))
sun.set_actor_label('Desert afternoon sun')
sun.light_component.set_editor_property('intensity',2.0)
sun.light_component.set_editor_property('mobility',unreal.ComponentMobility.MOVABLE)
sun.light_component.set_editor_property('atmosphere_sun_light',True)
sky=scene_actor(unreal.SkyLight,unreal.Vector(0,0,300000))
sky.light_component.set_editor_property('mobility',unreal.ComponentMobility.MOVABLE)
sky.light_component.set_editor_property('real_time_capture',False)
sky.light_component.set_editor_property('intensity',0.6)
scene_actor(unreal.SkyAtmosphere,unreal.Vector(0,0,0))
fog=scene_actor(unreal.ExponentialHeightFog,unreal.Vector(0,0,-100000))
fog.component.set_editor_property('fog_density',0.0005)
scene_actor(unreal.PlayerStart,unreal.Vector(0,0,100000))
if not unreal.EditorLoadingAndSavingUtils.save_map(world,map_path):
    raise RuntimeError('Map save failed')
unreal.EditorLoadingAndSavingUtils.save_dirty_packages(True,True)
unreal.log('SWARMCC_BOOTSTRAP_OK')
