'use strict';

// The reviewed 64-bit client stores nine inline platform bulk descriptors in
// each SoundNodeWave. Checking only its Ogg bytes misses a truncated UObject.
module.exports=function verifyNativePackage(container,start,end){
  const data=container.subarray(start,end);
  function requireValue(ok,reason){if(!ok)throw Error('Invalid native sound package: '+reason+'.');}
  function range(at,size){requireValue(Number.isSafeInteger(at)&&Number.isSafeInteger(size)&&at>=0&&size>=0&&at+size<=data.length,'field range');}
  function int(at){range(at,4);return data.readInt32LE(at);}
  function word(at){range(at,4);return data.readUInt32LE(at);}
  requireValue(word(0)===0x9e2a83c1,'signature');
  const targetLength=int(12),summary=16+targetLength;
  requireValue(targetLength>4&&targetLength<=512,'target length');range(16,targetLength);
  requireValue(!data.subarray(16,summary).includes(0),'NUL in MOD target');
  const nameCount=int(summary+4),nameOffset=int(summary+8),exportCount=int(summary+12),exportOffset=int(summary+16),importCount=int(summary+20),importOffset=int(summary+24);
  requireValue(nameCount>0&&nameCount<=4096&&exportCount>0&&exportCount<=4096&&importCount>0&&importCount<=4096,'table counts');
  requireValue(int(summary+64)===1&&int(summary+68)===exportCount&&int(summary+72)===nameCount&&int(summary+76)===0,'native generation context');
  requireValue(int(summary+88)===0&&int(summary+92)===0,'compressed platform layout');
  const names=[];let at=nameOffset;
  for(let index=0;index<nameCount;index++){
    const length=int(at);requireValue(length>0&&length<=4096,'name length');range(at+4,length+8);
    requireValue(data[at+3+length]===0,'name terminator');names.push(data.toString('ascii',at+4,at+3+length));at+=4+length+8;
  }
  requireValue(at<=int(8),'name table outside header');
  function name(index){requireValue(index>=0&&index<names.length,'name index');return names[index];}
  range(importOffset,importCount*28);
  const imports=Array.from({length:importCount},(_,index)=>name(int(importOffset+index*28+20)));
  const exports=[];at=exportOffset;
  for(let index=0;index<exportCount;index++){
    range(at,36);const kind=int(at),size=int(at+32),serial=size?int(at+36):0;
    requireValue(kind<0&&-kind<=imports.length&&size>=0,'export metadata');
    if(size){range(serial,size);requireValue(serial>=int(8)&&int(serial)===-1,'native object context');}
    const extraAt=at+(size?40:36),extra=int(extraAt+4);requireValue(extra>=0&&extra<=128,'export extension');range(extraAt,28+extra*4);
    exports.push({kind:imports[-kind-1],size,serial,sizeOffset:at+32});at=extraAt+28+extra*4;
  }
  const waves=[];
  for(const entry of exports){
    if(entry.kind!=='SoundNodeWave')continue;
    const serialEnd=entry.serial+entry.size,props={};at=entry.serial+4;
    for(let count=0;count<8;count++){
      const property=name(int(at));requireValue(word(at+4)===0,'numbered wave property');at+=8;
      if(property==='None')break;
      const type=name(int(at));requireValue(word(at+4)===0&&int(at+8)===4&&int(at+12)===0,'wave property format');at+=16;
      requireValue(!props[property]&&((property==='Duration'&&type==='FloatProperty')||(['NumChannels','SampleRate'].includes(property)&&type==='IntProperty')),'unknown wave property');
      props[property]={at,value:type==='FloatProperty'?data.readFloatLE(at):int(at)};at+=4;
    }
    requireValue(Object.keys(props).length===3&&props.Duration&&props.NumChannels&&props.SampleRate,'wave properties');
    requireValue(Number.isFinite(props.Duration.value)&&props.Duration.value>0&&[1,2].includes(props.NumChannels.value)&&props.SampleRate.value>=8000&&props.SampleRate.value<=192000,'wave format values');
    const pointers=[];let count=0;
    while(at<serialEnd){
      range(at,16);requireValue(at+16<=serialEnd,'truncated bulk descriptor');
      const flags=int(at),elements=int(at+4),size=int(at+8),offset=int(at+12);
      requireValue(flags===0&&size>=0&&elements===size&&offset===at+16&&offset+size<=serialEnd,'bulk descriptor pointer or size');
      requireValue(count===1?size>=32:size===0,'platform audio layout');
      if(count===1)requireValue(data.toString('ascii',offset,offset+4)==='OggS','missing PC Ogg');
      pointers.push(at+12);at+=16+size;count++;
    }
    requireValue(at===serialEnd&&count===9,'missing native platform bulk descriptors');
    waves.push({serialOffset:entry.serial,serialSize:entry.size,sizeOffset:entry.sizeOffset,bulkPointers:pointers,properties:props});
  }
  requireValue(waves.length>0,'missing wave slots');
  return {waveCount:waves.length,bulkPointerCount:waves.length*9,waves};
};
