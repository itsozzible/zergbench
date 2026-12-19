export const print = `
precision highp float;
varying vec2 v;
uniform sampler2D ink,tape;
uniform vec2 size,mouse;
uniform float time,night,pulse,chroma,grade;
uniform vec3 ink0,ink1,ink2,ink3,stock;
float luma(vec3 c){return dot(c,vec3(.25,.625,.125));}
float rand(vec2 p){return fract(sin(dot(p,vec2(41.5,289.3)))*39272.174);}
vec3 printTone(float y){
 vec3 c=mix(ink0,ink1,smoothstep(.05,.46,y));
 c=mix(c,ink2,smoothstep(.34,.80,y));
 return mix(c,ink3,smoothstep(.74,.98,y));
}
vec3 tone(vec4 tex){
 vec3 s=sqrt(max(tex.rgb,vec3(0.)));
 float y=luma(s);
 float cel=.20*smoothstep(.03,.20,y)+.36*smoothstep(.26,.32,y)+.32*smoothstep(.67,.71,y)+.12*smoothstep(.86,.90,y);
 return printTone(mix(y,cel,.38))+.49*(s-y);
}
void main(){
 bool stage=grade>.5;
 vec2 px=1./size;
 float row=rand(vec2(floor(v.y*38.),floor(time*14.)));
 float split=chroma*chroma;
 vec2 uv=v;
 uv.x+=.053*split*(row-.87)*step(.85,row);
 float fringe=.00078+split*.008;
 vec2 dx=vec2(fringe*(.6+1.7*abs(v.x-.5)),0.);
 vec2 fit=vec2(min(1.,size.x/size.y*.5625),min(1.,size.y/size.x*1.77778));
 vec2 paper=(uv-.5)*fit*(.916-.058*pulse)+.5+mouse*.036;
 vec3 film=texture2D(tape,paper).rgb;
 film.r=texture2D(tape,paper+dx*1.5).r;
 film.b=texture2D(tape,paper-dx*1.5).b;
 float y=luma(film);
 vec4 subject=texture2D(ink,uv);
 float alpha=subject.a;
 vec3 figure=vec3(0.);
 float lum=0.;
 if(alpha>.001){
  figure=tone(subject);
  figure.r=tone(texture2D(ink,uv-dx)).r;
  figure.b=tone(texture2D(ink,uv+dx)).b;
  float inside=min(min(texture2D(ink,uv+vec2(px.x,0.)).a,texture2D(ink,uv-vec2(px.x,0.)).a),min(texture2D(ink,uv+vec2(0.,px.y)).a,texture2D(ink,uv-vec2(0.,px.y)).a));
  float rim=max(0.,alpha-inside);
  figure=mix(figure,printTone(.14),rim*.84);
  lum=luma(figure);
 }
 float light=smoothstep(.53,1.,y);
 vec3 base=printTone(mix(.53+.49*y,.06+.44*y,night));
 vec3 color;
 if(stage){
    // The overhead lights and rocket plume print through the animated ink.
    base=printTone(.28+y*.81);
    base+=.17*(film-y);
    if(grade<1.5){
      color=mix(base,figure*.93+base*.07,alpha*.84);
      color+=.22*light*alpha;
    }else if(grade<2.5){
      // Tower and ignition. Preserve the color of the source flame.
      vec3 dusk=mix(vec3(.07,.037,.23),vec3(.67,.226,.34),smoothstep(.0,.46,y));
      dusk=mix(dusk,vec3(1.,.83,.64),smoothstep(.28,.8,y));
      base=film*.62+dusk*.71+vec3(.15,.05,.16)*(1.-v.y);
      vec3 key=mix(vec3(.08,.04,.25),vec3(1.,.78,.73),lum);
      key=mix(key,figure,.37);
      color=mix(base,base*.39+key*.64,alpha);
      color+=alpha*light*vec3(.82,.47,.17);
    }else if(grade<3.5){
      base=film*1.18+vec3(.028,.023,.128);
      color=mix(base,figure*.83+base*.5,alpha);
      color+=light*alpha*.32;
    }else{
      vec3 rose=mix(vec3(.1,.02,.22),vec3(.92,.44,.32),smoothstep(.15,.65,y));
      rose=mix(rose,vec3(1.,.97,.71),smoothstep(.64,.83,y));
      base=mix(film,rose,.63);
      color=mix(base,figure*.83+base*.17,alpha*.9);
    }
    color*=1.03-.35*dot(uv-.5,uv-.5);
 }else{
    base=mix(base,stock,.21);
    color=mix(base,figure,alpha*.94);
    color+=.14*light*alpha;
    float edge=max(smoothstep(.65,.982,v.y),1.-smoothstep(.0,.23,v.y));
    color=mix(color,stock,.987*edge);
 }
 float grain=rand(v*size+floor(time*24.))-.5;
 color+=(.034+.042*float(stage))*grain+.012*cos(v.y*size.y*2.45+time*.9);
 color+=pulse*.084;
 gl_FragColor=vec4(color,1.);
}
`;
