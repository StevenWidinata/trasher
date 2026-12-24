"""Export untrained candidate backbones, only to time them in the browser (bench/)."""
import sys, warnings; warnings.filterwarnings('ignore')
from pathlib import Path
import onnx, timm, torch
from onnxconverter_common import float16
out=Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
for name,size in [a.split('@') for a in sys.argv[2:]]:
    size=int(size); kw={'img_size':size} if 'vit_' in name and 'mobile' not in name and 'fast' not in name else {}
    try:
        m=timm.create_model(name,pretrained=False,num_classes=7,**kw).eval()
        if 'fastvit' in name or 'repvit' in name:
            from timm.utils.model import reparameterize_model; m=reparameterize_model(m)
        p=out/f"{name.split('.')[0]}-{size}.onnx"
        torch.onnx.export(m,(torch.rand(1,3,size,size),),p,input_names=['image'],output_names=['logits'],dynamic_axes={'image':{0:'n'},'logits':{0:'n'}},opset_version=17,dynamo=False)
        h=float16.convert_float_to_float16(onnx.load(p),keep_io_types=True,op_block_list=['ReduceL2','ReduceMean']); onnx.save(h,str(p))
        print(p.name,round(p.stat().st_size/1e6,1),'MB',round(sum(q.numel() for q in m.parameters())/1e6,1),'M params',flush=True)
    except Exception as e: print(name,'FAILED',repr(e)[:200],flush=True)
