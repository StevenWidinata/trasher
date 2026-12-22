"""Test photos pasted small onto a plain desk: whole scan square vs zoomed in on what changed.

Mirrors PresenceDetector.itemZoom in src/scan/presence.ts.
Usage: python small_items.py
"""
import numpy as np,torch,timm,torch.nn.functional as F
from PIL import Image,ImageOps
from concurrent.futures import ThreadPoolExecutor
from train import HERE,TARGETS,MEAN,STD,rows
ck=torch.load(HERE/'runs/convnextv2_nano/best.pt',map_location='cpu')
m=timm.create_model(ck['model'],pretrained=False,num_classes=len(TARGETS)); m.load_state_dict(ck['state']); m.cuda().eval()
items=rows('test'); y=torch.tensor([TARGETS.index(i['target']) for i in items])
load=lambda i:np.asarray(ImageOps.fit(Image.open(HERE/i['path']).convert('RGB'),(320,320)))
X=torch.from_numpy(np.stack(list(ThreadPoolExecutor(8).map(load,items)))).permute(0,3,1,2)
mean=torch.tensor(MEAN).view(1,3,1,1).cuda(); std=torch.tensor(STD).view(1,3,1,1).cuda()
rs=lambda t,s:F.interpolate(t,(s,s),mode='bilinear',antialias=True,align_corners=False)
L=torch.tensor([.299,.587,.114]).view(1,3,1,1).cuda(); C=448
def run(desk,lo,hi,seed=0):
    g=np.random.default_rng(seed); A=[];B=[];Z=[]
    with torch.no_grad(), torch.autocast('cuda'):
        for i in range(0,len(X),64):
            x=X[i:i+64].cuda().float(); bg=torch.tensor(desk).view(1,3,1,1).cuda()+4*torch.randn(1,3,C,C).cuda()
            f=bg.repeat(len(x),1,1,1)
            for k in range(len(x)):
                s=int(C*g.uniform(lo,hi)); a,b=g.integers(0,C-s+1,2); f[k:k+1,:,a:a+s,b:b+s]=rs(x[k:k+1],s)
            f=(f+4*torch.randn_like(f)).clamp(0,255)
            d=((rs(f,48)*L).sum(1)-(rs(bg,48)*L).sum(1)).abs()>28
            c=[]
            for k in range(len(x)):
                # ignore stray pixels: a row or column counts with 2 or more
                r=torch.where(d[k].sum(1)>=2)[0].cpu().numpy(); q=torch.where(d[k].sum(0)>=2)[0].cpu().numpy()
                if len(r)<2 or len(q)<2: c.append(rs(f[k:k+1],224)); Z.append(1); continue
                t,bt,l,rt=r[0],r[-1]+1,q[0],q[-1]+1
                s=min(48,max(max(bt-t,rt-l)*1.2,48*.4)); Z.append(s/48)
                t0=min(max((t+bt)/2-s/2,0),48-s); l0=min(max((l+rt)/2-s/2,0),48-s); u=C/48
                a,b,n=int(t0*u),int(l0*u),int(s*u); c.append(rs(f[k:k+1,:,a:a+n,b:b+n],224))
            nz=lambda v:(v/255-mean)/std
            A.append(m(nz(rs(f,224))).float().softmax(1).cpu()); B.append(m(nz(torch.cat(c))).float().softmax(1).cpu())
    A,B=torch.cat(A),torch.cat(B)
    for n,p in [('whole',A),('zoom',B),('both',(A+B)/2)]:
        c,h=p.max(1); ok=h==y; au=c>=.6
        print(f"  {n:5} acc {100*ok.float().mean():.1f} auto {100*au.float().mean():.1f} right {100*ok[au].float().mean():.1f} | "+' '.join(f"{t[:4]} {100*ok[y==j].float().mean():.0f}" for j,t in enumerate(TARGETS)),flush=True)
    print('  median zoom window',round(float(np.median(Z)),2))
for dn,desk in [('grey desk',(92.,88.,82.)),('white desk',(238.,236.,232.)),('wood desk',(165.,125.,85.))]:
    for lo,hi in [(.35,.55),(.55,.8),(.85,1.)]: print(dn,'item fills',lo,'-',hi); run(desk,lo,hi)
