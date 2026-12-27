#version 300 es
precision highp float;
uniform vec4 u[18];
uniform sampler2D source, mask, grade, sticker, background, foundation, clearSkin;
uniform sampler2D screenGift;
// Normalized anchor, width, packed-alpha flag. Zero width disables the top layer.
uniform vec4 screenLayout;
uniform bool hasMask, hasBackground, hasClear, hasFoundation, compare, packedAlpha;
in vec2 uv;
out vec4 color;
#define resolution u[0].xy
#define faceWidth u[1].z

mat2 rotate(float a) { return mat2(cos(a),sin(a),-sin(a),cos(a)); }
float oval(vec2 p,vec2 radius) {
    return 1.-smoothstep(.58,1.,length(p/max(radius,vec2(.001))));
}
vec4 over(vec4 base,vec4 top) {
    float a = base.a*(1.-top.a);
    return vec4((base.rgb*a+top.rgb*top.a)/max(.00001,a+top.a),a+top.a);
}
// Studio LUTs tile the blue slices of a 64^3 cube in an 8x8 PNG.
vec3 cube(sampler2D tex,vec3 rgb) {
    float width=float(textureSize(tex,0).x);
    float grid=round(pow(width,1./3.));
    float edge=grid*grid;
    vec3 p=clamp(rgb,0.,1.)*(edge-1.);
    vec2 z=vec2(floor(p.b),ceil(p.b));
    vec2 x=mod(z,grid)*edge+p.r+.5;
    vec2 y=floor(z/grid)*edge+p.g+.5;
    return mix(texture(tex,vec2(x.x,y.x)/width).rgb,
               texture(tex,vec2(x.y,y.y)/width).rgb,fract(p.b));
}
vec2 chroma(vec3 c) {
    return .5+vec2(dot(c,vec3(-.169,-.331,.5)),dot(c,vec3(.5,-.419,-.081)));
}
vec3 soften(vec2 p,vec3 src,float radius,float edge) {
    vec3 sum=src;
    float weight=1.;
    for (int i=1;i<=20;i++) {
        float a=float(i)*2.39996;
        vec2 d=vec2(cos(a),sin(a))*sqrt(float(i)*.05);
        vec3 c=texture(source,p+d*radius/resolution).rgb;
        float w=1./(1.+edge*dot(c-src,c-src));
        sum+=w*c;
        weight+=w;
    }
    return sum/weight;
}
// AlphaPlayer stores RGB and matte side by side. Both slots share the same
// fit and straight-alpha compositing rules, even on a transparent canvas.
vec4 sampleGift(sampler2D tex,vec2 p,vec2 anchor,float width,float angle,bool split,float opacity) {
    vec2 size=vec2(textureSize(tex,0));
    if(split) {
        size.x*=.5;
        width*=min(1.,resolution.y*size.x/(resolution.x*size.y));
    }
    vec2 pos=rotate(-angle)*((p-anchor)*resolution)/(width*size/size.x)+.5;
    if(any(lessThan(pos,vec2(0.))) || any(greaterThan(pos,vec2(1.)))) return vec4(0.);
    vec4 layer;
    if(split) {
        vec2 rgb=vec2(clamp(pos.x,.5/size.x,1.-.5/size.x)*.5,pos.y);
        layer=vec4(texture(tex,rgb).rgb,texture(tex,rgb+vec2(.5,0.)).r);
    } else layer=texture(tex,pos);
    layer.a*=opacity;
    return layer;
}
void main() {
    vec2 p=uv;
    if(u[14].z>.5) p.x=1.-p.x;
    vec4 original=texture(source,p);
    if(compare){ color=original; return; }
    mat2 local=rotate(-u[0].w);
    vec2 q=p;
    float skin=0.,eyes=0.,lip=0.,mouth=0.,cheek=0.;
    if(faceWidth>0.) {
        vec2 f=local*((p-u[1].xy)*resolution);
        vec2 radius=u[1].zw*vec2(.54,.51);
        vec2 delta=vec2(0.);
        delta.x+=f.x*u[4].y*.2*oval(f-vec2(0.,radius.y*.32),radius*1.28);
        vec2 nose=local*((p-u[3].xy)*resolution);
        delta.x+=nose.x*u[4].z*.35*oval(nose,faceWidth*vec2(.24,.23));
        for(int i=0;i<2;i++) {
            vec2 eye=local*((p-(i==0?u[2].xy:u[2].zw))*resolution);
            delta-=eye*u[4].x*.32*oval(eye,faceWidth*vec2(.21,.16));
            delta.y+=faceWidth*.04*u[5].x*oval(eye+vec2(0.,faceWidth*.12),faceWidth*vec2(.22,.12));
            eyes+=oval(eye,vec2(u[17].w*.79,faceWidth*.092));
            cheek+=oval(eye-vec2(0.,faceWidth*.22),faceWidth*vec2(.19,.13));
        }
        vec2 m=local*((p-u[3].zw)*resolution);
        delta-=m*.25*u[4].w*oval(m,faceWidth*vec2(.28,.17));
        mouth=oval(m,vec2(.45*u[17].x,.55*u[17].z));
        lip=max(0.,oval(m,u[17].xy*vec2(.57,.59))-mouth);
        skin=oval(f,radius)*clamp(1.-eyes-lip-mouth,0.,1.);
        q+=transpose(local)*delta/resolution;
    }
    // Procedural motion for velocity/strength, independent of Studio Bach inference.
    float t=u[0].z;
    q.x+=sin(20.*q.y+t*(1.+9.*u[16].y))*.013*u[16].x;
    vec4 fg=texture(source,q);
    vec2 offset=u[12].xy*.035*sin(t*(1.+u[12].z*10.))*mix(1.,length(q-.5)*2.,u[12].w);
    fg.r=texture(source,q+offset).r;
    fg.b=texture(source,q-offset).b;
    vec3 c=fg.rgb;
    if(skin>0.) {
        if(u[5].y>0.) c=mix(c,soften(q,c,faceWidth*.023,36.),skin*u[5].y);
        if(hasClear) c=mix(c,cube(clearSkin,c),skin*u[5].z);
        else c+=skin*u[5].z*.09;
        if(hasFoundation) c=mix(c,cube(foundation,c),skin*u[7].x);
        c+=skin*cheek*u[6].w*vec3(.09,-.045,-.03);
    }
    c+=lip*(vec3(.15,-.065,-.034)*u[6].x+vec3(.085,-.018,-.013)*u[6].y);
    c*=1.-.2*eyes*u[6].z;
    c+=mouth*u[5].w*smoothstep(.36,.72,c.g)*vec3(.1,.12,.18);
    c=pow(max(vec3(0.),(c-.5)*u[11].x+.5+u[11].y),vec3(1./u[11].z));
    c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,u[11].w);
    if(u[7].y>0.) c=mix(c,cube(grade,c),u[7].y);
    if(u[8].w>.5) {
        vec2 key=u[15].z>.5?u[15].xy:chroma(u[8].rgb);
        float d=distance(chroma(original.rgb),key);
        float a=smoothstep(u[9].x,u[9].x+max(.001,u[9].y),d);
        fg.a*=mix(a,1.,u[9].w);
        c=mix(vec3(dot(c,vec3(.299,.587,.114))),c,smoothstep(u[9].x,u[9].x+max(.001,u[9].z),d));
    }
    vec4 back=vec4(0.);
    if(hasMask && (u[7].w>0. || u[7].z>0.)) {
        float confidence=texture(mask,p).r+u[10].z*.35;
        float a=smoothstep(.32,.68,confidence);
        if(u[7].z>0.) back=vec4(soften(p,original.rgb,24.*u[7].z,0.),original.a);
        fg.a*=a*u[10].x;
        float edge=smoothstep(.18,.45,confidence)*(1.-a)*u[10].y;
        c=mix(c,vec3(1.),edge);
        fg.a=max(fg.a,edge);
    }
    if(hasBackground && u[15].w>0.) {
        vec2 scale=vec2(textureSize(background,0))/resolution;
        vec4 bg=texture(background,(uv-.5)*min(scale.x,scale.y)/scale+.5);
        bg.a*=u[10].w;
        back=over(back,bg);
    }
    color=u[14].w>.5?vec4(0.):over(back,vec4(clamp(c,0.,1.),fg.a));
    if(u[13].w>0. && (u[14].x<=.5 || faceWidth>0.)) {
        vec2 anchor=u[13].xy;
        float w=u[13].z*resolution.x;
        float angle=u[14].y;
        if(u[14].x>.5) {
            anchor=u[16].zw+transpose(local)*((anchor-.5)*faceWidth)/resolution;
            w=u[13].z*faceWidth;
            angle+=u[0].w;
        }
        color=over(color,sampleGift(sticker,p,anchor,w,angle,packedAlpha,u[13].w));
    }
    if(screenLayout.z>0.) {
        color=over(color,sampleGift(screenGift,p,screenLayout.xy,
                                   screenLayout.z*resolution.x,0.,screenLayout.w>.5,1.));
    }
}
