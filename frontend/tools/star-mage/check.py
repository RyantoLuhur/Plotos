"""Validate the embedded actor against its manifest, including actual binary data."""
from pathlib import Path
import json
import struct
import numpy as np

root=Path(__file__).resolve().parents[2]/'public/star-mage'
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8-sig'))
raw=(root/'Aster.glb').read_bytes()
magic,version,total,jlen=struct.unpack_from('<4sIII',raw)
assert (magic,version,total)==(b'glTF',2,len(raw))
g=json.loads(raw[20:20+jlen]);data=raw[28+jlen:]
def read(i):
    a=g['accessors'][i];v=g['bufferViews'][a['bufferView']]
    dims={'VEC3':3,'VEC4':4,'VEC2':2,'MAT4':16,'SCALAR':1}[a['type']]
    dtype={5121:'u1',5123:'<u2',5126:'<f4'}[a['componentType']]
    result=np.frombuffer(data,dtype,count=a['count']*dims,offset=v.get('byteOffset',0)).reshape(-1,dims)
    assert np.all(np.isfinite(result))
    return result
nodes=g['nodes'];names=[n['name'] for n in nodes];skin=g['skins'][0]
assert all(e['name'] in names for e in manifest['rig']['sockets'])
assert nodes[names.index('HandR')]['children'].count(names.index('StaffSocket'))==1
assert names.index('Orrery') in nodes[names.index('StaffSocket')]['children']
assert np.isfinite(read(skin['inverseBindMatrices'])).all()
tri=0;height=0
for mesh in g['meshes']:
    pr=mesh['primitives'][0];att=pr['attributes'];p=read(att['POSITION']);height=max(height,p[:,1].max())
    w=read(att['WEIGHTS_0']);assert np.allclose(w.sum(axis=1),1) and w.min()>=0
    assert read(att['JOINTS_0']).max()<len(skin['joints'])
    f=read(pr['indices']).reshape(-1,3);assert f.max()<len(p)
    assert np.all(np.linalg.norm(np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]]),axis=1)>1e-12)
    tri+=len(f)
    if mesh['name']=='Boots':assert abs(p[:,1].min())<1e-6
assert abs(manifest['rig']['actorHeightMeters']-height)<.015
assert 'KHR_materials_unlit' in g['materials'][0]['extensions']
budget=manifest['budget']
for key,count in [('runtimeTriangles',tri),('runtimeBytes',total),('skinnedMeshes',len(g['meshes'])),('bones',len(skin['joints'])),('textures',len(g['textures'])),('materials',len(g['materials']))]:assert count<=budget[key]
assert {a['id'] for a in manifest['actions']}=={a['name'] for a in g['animations']}
for clip in g['animations']:
    meta=next(a for a in manifest['actions'] if a['id']==clip['name'])
    for ch in clip['channels']:
        s=clip['samplers'][ch['sampler']];t=read(s['input']).ravel();v=read(s['output'])
        assert np.all(np.diff(t)>0) and abs(t[-1]-meta['durationSeconds'])<1e-5
        if meta['loop']:assert np.allclose(v[0],v[-1],atol=1e-6)
    if clip['name']=='Starcast':
        c=next(c for c in clip['channels'] if c['target']['node']==names.index('Orrery'))
        q=read(clip['samplers'][c['sampler']]['output']);assert np.linalg.norm(q[len(q)//2]-q[0])>1
print(f'Validated {tri:,} triangles, {len(skin["joints"])} joints, {height:.3f} m and {total:,} bytes.')
