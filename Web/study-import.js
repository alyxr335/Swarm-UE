// File boundary between Scenario Studio and Lab. No asset paths are resolved here.
(function(root,factory){
  if(typeof module!=='undefined')module.exports=factory(require('./study-model.js'));
  else root.StudyImport=factory(root.Study);
})(globalThis,Study=>{
  'use strict';
  const bundleTag='SwarmCC.Lab/1';
  const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const kinds=['water','road','bridge','building','tree'];
  function check(ok,reason){if(!ok)throw Error(reason);}
  function dimension(value){return Number.isFinite(value)&&value>=0.1&&value<=100000;}
  function validatePreview(map){
    check(isObject(map)&&dimension(map.widthM)&&dimension(map.heightM),'labPreview 需要有效的 widthM 和 heightM（米）');
    check(Array.isArray(map.objects)&&map.objects.length>0&&map.objects.length<=1000,'labPreview.objects 需要 1–1000 个对象');
    map.objects.forEach((o,i)=>{
      const key='labPreview.objects['+i+']';
      check(isObject(o)&&kinds.includes(o.kind),key+' 的 kind 未支持');
      check(Number.isFinite(o.xM)&&Math.abs(o.xM)<=map.widthM/2&&Number.isFinite(o.yM)&&Math.abs(o.yM)<=map.heightM/2,key+' 中心超出场景或坐标无效');
      check(dimension(o.widthM)&&dimension(o.depthM),key+' 的尺寸无效');
      check(o.yawDeg===undefined||Number.isFinite(o.yawDeg),key+' 的 yawDeg 无效');
    });
  }
  function validateScene(scene,preset){
    check(isObject(scene),'缺少场景对象');
    check(scene.schemaVersion===1,'场景 schemaVersion 目前仅支持数字 1');
    check(typeof scene.sceneId==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(scene.sceneId),'sceneId 需为 1–64 位字母、数字、点、横线或下划线，以字母或数字开头');
    check(scene.name===undefined||typeof scene.name==='string'&&scene.name.length<=80,'场景名称最多 80 字符');
    check(Number.isSafeInteger(scene.seed)&&scene.seed>=0,'场景 seed 必须是非负整数');
    check(scene.task===undefined||scene.task===preset.task,'场景 task 与实验任务不符');
    if(scene.labPreview!==undefined)validatePreview(scene.labPreview);
    return scene;
  }
  function presetOnly(raw){
    const config=Study.config(raw);
    check(Object.keys(raw).every(key=>Object.hasOwn(Study.defaults,key)),'实验方案只接受约定的十项参数，场景数据请单独保存');
    return config;
  }
  function decode(inputs){
    check(inputs.length===1||inputs.length===2,'请选择一份方案，或同时选择场景和方案');
    let preset=null,scene=null;
    for(const input of inputs){
      check(isObject(input),'需要 JSON 对象，不能导入实验记录数组');
      if(input.format===bundleTag){
        check(inputs.length===1,'Lab 合并包请单独导入');
        preset=presetOnly(input.studyPreset);
        scene=validateScene(input.scenario,preset);
      }else if('schemaVersion' in input||'sceneId' in input){
        check(!scene,'一次只能导入一个场景');
        scene=input;
      }else{
        check(!preset,'一次只能导入一份十项方案');
        preset=presetOnly(input);
      }
    }
    if(!preset&&scene?.studyPreset)preset=presetOnly(scene.studyPreset);
    check(preset,'请同时选中 scenario.json 和 study-preset.json，或在场景中附上 studyPreset');
    if(scene){
      validateScene(scene,preset);
      if(scene.studyPreset){
        const embedded=presetOnly(scene.studyPreset);
        const keys=inputs[0].format===bundleTag?(scene.labPreview?['task','density']:['task']):Object.keys(embedded);
        check(keys.every(k=>preset[k]===embedded[k]),'场景内置方案与所选参数冲突，请核对后再导入');
      }
      // Pin the task even if a producer supplied it only in the companion preset.
      scene={...scene,task:preset.task};
      check(new TextEncoder().encode(JSON.stringify(encode(preset,scene))).length<=1048500,'合并后超过 1 MiB，请将模型等资源单独交付');
    }
    return {preset,scene};
  }
  function encode(preset,scene){
    return scene?{format:bundleTag,studyPreset:preset,scenario:scene}:preset;
  }
  return {decode,encode};
});
