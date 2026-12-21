import sharp from 'sharp';
/** Prolonge uniquement le RGB sous la transparence, pour éviter les franges noires
 * avec les mipmaps et le filtrage bilinéaire. L'alpha et les pixels opaques restent exacts. */
export async function dilaterAlpha(input,iterations=8){
  const {data,info}=await sharp(input).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const {width:w,height:h}=info,pixels=w*h;
  let valid=new Uint8Array(pixels);for(let i=0;i<pixels;i++)valid[i]=data[i*4+3]>=128?1:0;
  for(let pass=0;pass<iterations;pass++){
    const next=valid.slice(),updates=[];
    for(let i=0;i<pixels;i++)if(!valid[i]){
      const x=i%w,y=Math.floor(i/w);let n=0,r=0,g=0,b=0;
      for(const j of [x?i-1:-1,x<w-1?i+1:-1,y?i-w:-1,y<h-1?i+w:-1])if(j>=0&&valid[j]){r+=data[j*4];g+=data[j*4+1];b+=data[j*4+2];n++;}
      if(n){next[i]=1;updates.push(i,Math.round(r/n),Math.round(g/n),Math.round(b/n));}
    }
    if(!updates.length)break;
    for(let j=0;j<updates.length;j+=4){const i=updates[j]*4;data[i]=updates[j+1];data[i+1]=updates[j+2];data[i+2]=updates[j+3];}valid=next;
  }
  return sharp(data,{raw:{width:w,height:h,channels:4}}).png({compressionLevel:9}).toBuffer();
}
