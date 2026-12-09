"""Author and export the Aster character. Requires NumPy and Pillow."""
from pathlib import Path
from collections import defaultdict
import math, json, struct, io
import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / 'public/star-mage'
TAU = 2 * math.pi
V = np.array
palette = {
    'skin': ('ffe6cf','e8aa96'), 'hood': ('53528b','242342'),
    'silk': ('7f87b6','3c406e'), 'hair': ('ffcba4','cb7777'),
    'cream': ('fff0cb','ddbe9a'), 'gold': ('ffe9a1','dc955e'),
    'wood': ('af7560','653e47'), 'boot': ('81515a','402f46'),
    'ink': ('563948','382e45'), 'teal': ('9af1da','408f98'),
    'blush': ('f7b7a5','eaa08d'), 'eye': ('ffffff','ffe4da'),
    'bag': ('db9776','955e5e'), 'dark': ('38354f','272637')
}
tile=192
atlas=Image.new('RGB',(tile*4,tile*4))
locations={}
for idx,(name,(hi,lo)) in enumerate(palette.items()):
    u,v=np.meshgrid(np.linspace(0,1,tile),np.linspace(0,1,tile))
    ramp=.78*v+.1*(1-np.cos(TAU*u))+.035*np.sin(TAU*(u*5+v*.15))
    if name in ('hair','wood'): ramp+=.07*np.cos(TAU*(u*9+.25*np.sin(v*4)))
    c=lambda h: np.array(list(bytes.fromhex(h)))
    pic=Image.fromarray(np.uint8(np.clip(c(hi)*(1-ramp[...,None])+c(lo)*ramp[...,None],0,255)))
    draw=ImageDraw.Draw(pic)
    if name in ('hood','silk'):
        for j in range(12):
            x=(j*73+13)%tile;y=28+(j*43)%130
            draw.polygon([(x,y-3),(x+1,y-1),(x+3,y),(x+1,y+1),(x,y+3),(x-1,y+1),(x-3,y),(x-1,y-1)],fill='#dcb59c')
        draw.line([(0,175),(192,175)],fill='#e2bd8a',width=3)
        draw.line([(0,181),(192,181)],fill='#b79997',width=1)
    if name=='eye':
        draw.ellipse((28,-12,163,193),fill='#392d4c')
        for y in range(14,176):
            rad=math.sqrt(max(0,1-((y-88)/90)**2))*57
            f=(y-14)/161
            draw.line((96-rad,y,96+rad,y),fill=tuple(np.uint8(V([51,56,87])*(1-f)+V([137,224,193])*f)))
        draw.ellipse((75,25,117,125),fill='#353451')
        draw.ellipse((48,22,78,49),fill='#fff7e8');draw.ellipse((117,130,130,141),fill='#ffedc7')
    loc=(idx%4,idx//4);locations[name]=loc;atlas.paste(pic,(loc[0]*tile,loc[1]*tile))
nodes=[]; ids={}; piv=[]; meshes=defaultdict(lambda:[[],[],[],[],[]])
def bone(n,parent,p):
    pos=np.array(p,float); i=len(nodes);ids[n]=i;piv.append(pos)
    nodes.append(dict(name=n,translation=(pos-(piv[ids[parent]] if parent else 0)).tolist()))
    if parent:nodes[ids[parent]].setdefault('children',[]).append(i)
bone('Root',None,(0,0,0));bone('Hips','Root',(0,.52,0));bone('Spine','Hips',(0,.65,0));bone('Chest','Spine',(0,.77,0));bone('Neck','Chest',(0,.87,0));bone('Head','Neck',(0,.91,.01))
bone('CloakGuide','Chest',(0,.8,-.06));bone('Back','Chest',(0,.76,-.12))
for s,k in [(-1,'R'),(1,'L')]:
    for n,p,x,y,z in [('Shoulder','Chest',.09,.8,0),('Arm','Shoulder',.146,.79,0),('Elbow','Arm',.213,.667,.018),('Hand','Elbow',.266,.622,.096),('Thigh','Hips',.085,.52,0),('Knee','Thigh',.092,.29,.008),('Foot','Knee',.094,.095,0),('Toe','Foot',.094,.037,.069),('Hair','Head',.213,1.16,.10)]:
        bone(n+k,p if p in ['Chest','Hips','Head'] else p+k,(s*x,y,z))
    for j,n in enumerate(['Thumb','Index','Middle','Ring','Little']):
        bone(n+k,'Hand'+k,(s*(.253+.009*j),.613,.104))
bone('StaffSocket','HandR',(-.27,.606,.125))
bone('Orrery','StaffSocket',(-.359,1.224,.125))

def surface(group,mat,joint,fn,nu=20,nv=10,weight=None,tex=None):
    pos,uv,js,ws,ind=meshes[group];off=len(pos);tilex,tiley=locations[mat]
    for j in range(nv+1):
        v=j/nv
        for i in range(nu+1):
            u=i/nu;p=fn(u,v);pos.append(p)
            a,b=tex(u,v) if tex else (u,1-v);uv.append(((tilex+(.014+.972*a))/4,(tiley+(.014+.972*b))/4))
            mix=weight(v) if weight else 0
            js.append([ids[joint] if mix<1 else 0,ids[weight.other] if mix>0 else 0,0,0]);ws.append([1-mix,mix,0,0])
            if i and j:
                d=off+j*(nu+1)+i;c=d-nu-1;ind.extend([c-1,c,d,c-1,d,d-1])
def blend(other,start,end):
    def f(v):return float(np.clip((v-start)/(end-start),0,1))
    f.other=other;return f
def shell(group,mat,bone,rows,nu=24,weight=None,pleat=0):
    a=np.array(rows)
    def fn(u,v):
        x,y,z,w,d=[np.interp(v,np.linspace(0,1,len(a)),col) for col in a.T]
        t=TAU*(u-.5);r=1+pleat*math.cos(8*t)
        return (x+w*r*math.sin(t),y,z+d*r*math.cos(t))
    surface(group,mat,bone,fn,nu,len(a)-1,weight)
def orb(group,mat,joint,center,r,nu=20,nv=12):
    def fn(u,v):
        a=TAU*(u-.5);b=math.pi*(v-.5)
        return V(center)+V(r)*[math.sin(a)*math.cos(b),math.sin(b),math.cos(a)*math.cos(b)]
    surface(group,mat,joint,fn,nu,nv)
def cord(group,mat,joint,path,radii,n=8):
    path=np.array(path,float)
    rings=[]
    for i,p in enumerate(path):
        tang=path[min(i+1,len(path)-1)]-path[max(0,i-1)];tang/=np.linalg.norm(tang)
        side=np.cross(tang,[0,0,1] if abs(tang[2])<.9 else [1,0,0]);side/=np.linalg.norm(side)
        rings.append((p,side*radii[i],np.cross(tang,side)*radii[i]))
    def fn(u,v):
        p,x,z=rings[round(v*(len(path)-1))];return p+x*math.cos(u*TAU)+z*math.sin(u*TAU)
    surface(group,mat,joint,fn,n,len(path)-1)
def star(group,mat,joint,x,y,z,r,depth,points=5):
    def fn(u,v):
        i=round(u*points*2);a=i*math.pi/points;r1=(r if i%2==0 else r*.46)*math.sin(v*math.pi)
        return (x+math.sin(a)*r1,y+math.cos(a)*r1,z+depth*math.cos(math.pi*v))
    surface(group,mat,joint,fn,2*points,2)
def dress(group,mat,joint,levels,pleat=0,weight=None):
    shell(group,mat,joint,[(0,y,0,w,d) for y,w,d in levels],36,weight,pleat)
# Permanent underdress, neck, layered skirt and fitted sleeves.
dress('Dress','cream','Hips',[(.343,0,0),(.343,.203,.143),(.36,.208,.145),(.52,.139,.101),(.65,.101,.084),(.76,.143,.093),(.81,.115,.078),(.84,.059,.047)],.036,blend('Chest',.52,.9))
dress('Dress','silk','Hips',[(.38,.207,.148),(.396,.207,.148),(.54,.144,.107),(.61,.12,.092)],.052)
dress('Dress','wood','Spine',[(.576,.132,.103),(.606,.126,.098)])
orb('Face','skin','Neck',(0,.854,.005),(.062,.077,.061))
orb('Face','skin','Head',(0,1.097,.027),(.242,.234,.199),40,24)
def skinz(x,y):
    return .027+.199*math.sqrt(max(.01,1-(x/.242)**2-((y-1.097)/.234)**2))
for s,k in [(-1,'R'),(1,'L')]:
    # Curved almond patches with matching painted UVs and a tapered upper lash.
    def eyelocal(u,v):
        x=s*(.037+.109*u);amp=max(0,math.sin(math.pi*u))**.58
        y=1.087+.016*u+amp*(-.027+.071*v)
        return x,y,skinz(x,y)+.003+.003*amp*math.sin(v*math.pi)
    surface('Eyes','eye','Head',eyelocal,22,8,tex=lambda u,v:(u if s==1 else 1-u,1-v))
    for name,ys,rad in [('Eyes',0,.006),('Eyebrows',.026,.006)]:
        path=[]
        for u in np.linspace(0,1,12):
            x,y,z=eyelocal(u,1);y+=ys+(math.sin(math.pi*u)*.006 if ys else 0)
            path.append((x,y,skinz(x,y)+.005))
        cord(name,'ink','Head',path,[.0007+rad*math.sin(math.pi*(i+.5)/12)**.62 for i in range(12)],6)
    for j in range(3):
        x=s*(.138+.009*j);y=1.061+.003*j
        cord('Face','blush','Head',[(x,y,skinz(x,y)+.001),(x+.004,y+.006,skinz(x+.004,y+.006)+.001)],[.0017,.0014],5)
path=[(x,1.026+40*x*x,skinz(x,1.026+40*x*x)+.002) for x in np.linspace(-.014,.014,9)]
cord('Face','ink','Head',path,[.0016]*9,6)
orb('Face','skin','Head',(0,1.064,.219),(.013,.013,.012),12,6)
# Copper fringe, layered bangs, twin tapered curls and a full rear hair cap.
def haircap(u,v):
    a=TAU*(u-.5);low=-.83+1.23*max(0,math.cos(a))**1.4;b=low+(math.pi/2-low)*v
    return (.251*math.sin(a)*math.cos(b),1.11+.239*math.sin(b),.018+.209*math.cos(a)*math.cos(b))
surface('Hair','hair','Head',haircap,38,12)
for s,k in [(-1,'R'),(1,'L')]:
    for i in range(3):
        x=.04+i*.056
        shell('Hair','hair','Head',[(s*(x-.029),1.30,-.009,.018,.03),(s*x,1.263,.128,.061,.055),(s*(x+.015),1.204,.175-i*.018,.057,.045),(s*(x+.037),1.15+i*.011,.19-i*.026,.001,.002)],16)
    shell('Hair','hair','Hair'+k,[(s*.196,1.207,.087,.044,.064),(s*.219,1.121,.087,.05,.064),(s*.218,1.007,.092,.048,.054),(s*.226,.939,.089,.037,.041),(s*.199,.896,.107,.001,.002)],18)
# Open hood with a thick rolled binding surrounding the face.
def hood(u,v):
    a=TAU*u;c=math.cos(a);ss=math.sin(a);b=v*math.pi*.5
    return (.277*ss*math.cos(b),1.125+(.258*c+.02)*math.cos(b)+.112*v*v,.021+.102*c*math.cos(b)+.079*(1-v)-.396*math.sin(b))
surface('Hood','hood','Head',hood,48,20)
rim=[hood(i/56,0) for i in range(57)]
cord('Hood','gold','Head',rim,[.006]*57,8)
# Cloak flares at the rear and opens above the brooch.
def mantle(u,v):
    a=(.28+u*(TAU-.56));c=math.cos(a);r=1+.045*math.cos(a*10)*v
    return ((.078+.218*v**.70)*math.sin(a)*r,.864-(.17+.21*(1-c)/2)*v,-.009+(.087+.123*v**.72)*c*r)
surface('Cloak','hood','Chest',mantle,44,12,blend('CloakGuide',.11,.85))
for s in [0,1]:
    cord('Cloak','gold','Chest',[mantle(s,v) for v in np.linspace(0,.75,8)],[.0035]*8)
star('Cloak','gold','Chest',0,.804,.138,.036,.009)
for j in range(7):
    x,y,z=mantle((j+1)/8,.82);star('Cloak','gold','CloakGuide',x,y,z+(.003 if z>0 else -.003),.011,.008,4)
for s,k in [(-1,'R'),(1,'L')]:
    def rows(entries):return [(s*x,y,z,w,d) for x,y,z,w,d in entries]
    shell('Sleeves','cream','Arm'+k,rows([(.14,.8,0,.051,.058),(.171,.749,0,.059,.062),(.209,.678,.016,.051,.054),(.231,.649,.043,.057,.057),(.252,.627,.078,.045,.045)]),18,blend('Elbow'+k,.38,.82))
    orb('Hands','skin','Hand'+k,(s*.268,.617,.1),(.029,.032,.034),16,9)
    for i,n in enumerate(['Thumb','Index','Middle','Ring','Little']):
        x=s*(.248+i*.009); y=.613+(i==0)*.009
        cord('Hands','skin',n+k,[(x,y,.108),(x,y-.011,.135),(x+s*.006,y-.022,.142),(x+s*.011,y-.023,.137)],[.0078,.0077,.0067,.003],8)
    shell('Leggings','dark','Thigh'+k,rows([(.085,.53,0,.055,.06),(.093,.32,0,.048,.055),(.094,.22,0,.043,.047),(.094,.07,.004,.035,.045)]),16,blend('Knee'+k,.35,.81))
    shell('Boots','boot','Foot'+k,rows([(.094,0,.035,0,0),(.094,0,.035,.057,.094),(.094,.02,.035,.06,.097),(.094,.058,.035,.059,.093),(.094,.094,.009,.048,.055),(.094,.207,0,.05,.051),(.094,.216,0,.053,.054)]),20)
    for h in [.112,.142,.172]:
        for sign in [-1,1]:
            cord('Boots','cream','Foot'+k,[(s*.094-sign*.023,h,.048),(s*.094,h+.013,.056),(s*.094+sign*.024,h+.026,.048)],[.0035,.0035,.0035],6)
# Satchel with stitched flap, buckle and cross-body strap.
orb('Satchel','bag','Hips',(.172,.511,.082),(.081,.068,.048),20,12)
orb('Satchel','wood','Hips',(.174,.539,.107),(.079,.044,.033),20,10)
star('Satchel','gold','Hips',.176,.526,.141,.019,.005,4)
cord('Satchel','wood','Chest',[(-.116,.793,.081),(-.046,.723,.102),(.046,.65,.101),(.122,.572,.119),(.169,.554,.106)],[.012]*5)
# Staff is entirely socket-bound. The gem and star rotate inside a fixed brass hoop.
cord('Staff','wood','StaffSocket',[(-.231,.068,.125),(-.26,.476,.125),(-.27,.606,.125),(-.321,1.01,.125),(-.359,1.122,.125)],[.009,.012,.014,.013,.021],12)
for h in [.535,.555,.655,.675,1.095,1.109]:
    x=np.interp(h,[.476,.606,1.01,1.122],[-.26,-.27,-.321,-.359]);orb('Staff','gold','StaffSocket',(x,h,.125),(.018,.005,.018),12,6)
rim=[(-.359+.098*math.sin(a),1.224+.102*math.cos(a),.125) for a in np.linspace(0,TAU,45)]
cord('Staff','gold','StaffSocket',rim,[.006]*45)
star('Staff ornament','gold','Orrery',-.359,1.224,.125,.083,.022)
orb('Staff ornament','teal','Orrery',(-.359,1.224,.144),(.025,.025,.012),12,6)

blob=bytearray();views=[];acc=[]
def view(data,target=None):
    blob.extend(bytes(-len(blob)%4));start=len(blob);blob.extend(data)
    entry=dict(buffer=0,byteOffset=start,byteLength=len(data))
    if target:entry['target']=target
    views.append(entry);return len(views)-1
def accessor(values,kind='VEC3',dtype='<f4',target=None,bounds=False):
    a=np.asarray(values,dtype=dtype)
    entry=dict(bufferView=view(a.tobytes(),target),type=kind,count=len(a),componentType={'<f4':5126,'<u2':5123,'u1':5121}[dtype])
    if bounds:entry.update(min=np.atleast_1d(a.min(axis=0)).tolist(),max=np.atleast_1d(a.max(axis=0)).tolist())
    acc.append(entry);return len(acc)-1
def quat(x=0,y=0,z=0):
    a,b,c=np.cos(np.radians([x,y,z])/2);d,e,f=np.sin(np.radians([x,y,z])/2)
    return [d*b*c-a*e*f,a*e*c+d*b*f,a*b*f-d*e*c,a*b*c+d*e*f]
durations={'Idle':3,'Walk':1,'Run':.7,'Starcast':1.6,'Hit':.48,'Dodge':.72,'Death':1.3}
anims=[]
for name,dur in durations.items():
    tracks=defaultdict(list);times=np.linspace(0,dur,49)
    for second in times:
        t=second/dur;a=TAU*t;q=math.sin(a);pulse=math.sin(math.pi*t)**2
        rot={'Chest':(1.3*q,1.2*q,0),'Head':(-q,1.8*q,.6*q),'CloakGuide':(2*q,0,0),'HairR':(0,0,2*q),'HairL':(0,0,-2*q)}
        offset=V([0.,0.,0.])
        if name in ('Walk','Run'):
            run=name=='Run'
            for s,k in [(-1,'R'),(1,'L')]:
                f=s*q;b=max(0,-s*math.cos(a))**2
                rot.update({ 'Thigh'+k:(-(39 if run else 24)*f-5,0,0),'Knee'+k:((58 if run else 34)*b+4,0,0),'Foot'+k:(13*f-16*b,0,0),'Arm'+k:((19 if run else 12)*f,0,0)})
            offset[1]=.01*q*q
        if name=='Starcast':
            rot['ArmR']=(-26*pulse,0,-12*pulse);rot['Chest']=(0,-11*pulse,0);rot['Orrery']=(0,0,360*(3*t*t-2*t**3))
        elif name=='Hit':rot['Chest']=(-17*pulse,12*pulse,0);rot['Head']=(-9*pulse,0,0)
        elif name=='Dodge':
            offset[:]=[.16*pulse,-.036*pulse,0];rot['Chest']=(9*pulse,0,-18*pulse)
            for k in 'LR':rot['Thigh'+k]=(-19*pulse,0,0);rot['Knee'+k]=(34*pulse,0,0)
        elif name=='Death':
            f=t*t*(3-2*t);rot['Hips']=(-85*f,0,-7*f);offset[:]=[0,-.29*f,-.16*f]
        for n,euler in rot.items():tracks[n,'rotation'].append(quat(*euler))
        if np.any(offset) or name in ('Walk','Run','Dodge','Death'):tracks['Hips','translation'].append(np.array(nodes[ids['Hips']]['translation'])+offset)
    time=accessor(times,'SCALAR',bounds=True);sam=[];ch=[]
    for (n,path),vals in tracks.items():
        ch.append(dict(sampler=len(sam),target=dict(node=ids[n],path=path)))
        sam.append(dict(input=time,output=accessor(vals,'VEC4' if path=='rotation' else 'VEC3'),interpolation='LINEAR'))
    anims.append(dict(name=name,samplers=sam,channels=ch))
ib=np.tile(np.eye(4),(len(piv),1,1));ib[:,3,:3]=-np.asarray(piv);inv=accessor(ib,'MAT4')
filemeshes=[];roots=[0];triangles=0
for n,(p,uv,j,w,ind) in meshes.items():
    p=np.array(p);faces=np.array(ind).reshape(-1,3)
    area=np.linalg.norm(np.cross(p[faces[:,1]]-p[faces[:,0]],p[faces[:,2]]-p[faces[:,0]]),axis=1)
    faces=faces[area>1e-12];used,ind=np.unique(faces,return_inverse=True);triangles+=len(faces)
    attrs={}
    for key,arr,typ,dt in [('POSITION',p,'VEC3','<f4'),('TEXCOORD_0',uv,'VEC2','<f4'),('JOINTS_0',j,'VEC4','u1'),('WEIGHTS_0',w,'VEC4','<f4')]:
        attrs[key]=accessor(np.asarray(arr)[used],typ,dt,34962,key=='POSITION')
    prim=dict(attributes=attrs,indices=accessor(ind.flatten(),'SCALAR','<u2',34963),material=0)
    roots.append(len(nodes));nodes.append(dict(name=n,mesh=len(filemeshes),skin=0));filemeshes.append(dict(name=n,primitives=[prim]))
buf=io.BytesIO();atlas.save(buf,'PNG',optimize=True);image=view(buf.getvalue())
doc=dict(asset=dict(version='2.0',generator='Aster local character authoring'),extensionsUsed=['KHR_materials_unlit'],extensionsRequired=['KHR_materials_unlit'],scene=0,scenes=[dict(nodes=roots)],nodes=nodes,meshes=filemeshes,skins=[dict(name='Aster humanoid',joints=list(range(len(piv))),skeleton=0,inverseBindMatrices=inv)],animations=anims,materials=[dict(name='Painted albedo',doubleSided=True,extensions={'KHR_materials_unlit':{}},pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),metallicFactor=0,roughnessFactor=1))],textures=[dict(source=0)],images=[dict(bufferView=image,mimeType='image/png')],bufferViews=views,accessors=acc,buffers=[dict(byteLength=len(blob))])
raw=json.dumps(doc,separators=(',',':')).encode();raw+=b' '*(-len(raw)%4);blob+=bytes(-len(blob)%4)
(OUT/'Aster.glb').write_bytes(struct.pack('<4sII',b'glTF',2,28+len(raw)+len(blob))+struct.pack('<I4s',len(raw),b'JSON')+raw+struct.pack('<I4s',len(blob),b'BIN\0')+blob)
print(triangles,'triangles;',len(piv),'joints;',len(filemeshes),'meshes')
