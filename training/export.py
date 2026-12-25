"""Export a trained run to ONNX for the browser and check it against PyTorch.

The exported graph takes RGB in 0..1, shape [N, 3, S, S], and returns
  logits     [N, 7]  raw class scores, softmax in the app
  embedding  [N, D]  L2-normalised features, used to learn from corrections

Usage: python export.py --run convnextv2_nano
Writes export/<run>/trasher.fp32.onnx, trasher.fp16.onnx and meta.json.
The fp16 file keeps the GRN reductions in fp32, so it is safe on WebGPU.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import timm
import torch
import torch.nn as nn
import torch.nn.functional as F
from onnxconverter_common import float16
from PIL import Image

from train import HERE, MEAN, STD, TARGETS, eval_tf, rows


class Deployable(nn.Module):
    def __init__(self, model: nn.Module):
        super().__init__()
        self.model = model
        self.register_buffer("mean", torch.tensor(MEAN).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor(STD).view(1, 3, 1, 1))

    def forward(self, x: torch.Tensor):
        x = (x - self.mean) / self.std
        pre = self.model.forward_head(self.model.forward_features(x), pre_logits=True)
        logits = self.model.get_classifier()(pre)
        return logits, F.normalize(pre, dim=1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    args = ap.parse_args()

    ckpt = torch.load(HERE / "runs" / args.run / "best.pt", map_location="cpu")
    size = ckpt["size"]
    model = timm.create_model(ckpt["model"], pretrained=False, num_classes=len(TARGETS))
    model.load_state_dict(ckpt["state"])
    net = Deployable(model).eval()

    out = HERE / "export" / args.run
    out.mkdir(parents=True, exist_ok=True)
    fp32 = out / "trasher.fp32.onnx"
    fp16 = out / "trasher.fp16.onnx"

    dummy = torch.rand(1, 3, size, size)
    torch.onnx.export(
        net, (dummy,), fp32, input_names=["image"], output_names=["logits", "embedding"],
        dynamic_axes={"image": {0: "n"}, "logits": {0: "n"}, "embedding": {0: "n"}},
        opset_version=17, dynamo=False,
    )
    onnx.checker.check_model(onnx.load(fp32))
    # ConvNeXt V2's GRN layers sum squares over the whole image. In true fp16
    # (WebGPU) that sum can pass 65,504 and turn into inf, then NaN. Keep those
    # reductions in fp32; everything else is stored and run in fp16.
    half = float16.convert_float_to_float16(
        onnx.load(fp32), keep_io_types=True, op_block_list=["ReduceL2", "ReduceMean"],
    )
    onnx.save(half, fp16)

    # Check both files against PyTorch on real test photos.
    tf = eval_tf(size)
    sample = rows("test")[::40][:64]
    batch = torch.stack([tf(Image.open(HERE / r["path"]).convert("RGB")) for r in sample])
    x = (batch * torch.tensor(STD).view(1, 3, 1, 1) + torch.tensor(MEAN).view(1, 3, 1, 1)).clamp(0, 1)
    with torch.no_grad():
        ref_logits, ref_emb = net(x)
    report = {}
    for path in (fp32, fp16):
        sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        logits, emb = sess.run(None, {"image": x.numpy()})
        agree = float((logits.argmax(1) == ref_logits.numpy().argmax(1)).mean())
        report[path.name] = {
            "size_mb": round(path.stat().st_size / 1e6, 1),
            "max_logit_diff": float(np.abs(logits - ref_logits.numpy()).max()),
            "min_embedding_cosine": float((emb * ref_emb.numpy()).sum(1).min()),
            "same_top_class": agree,
        }
        print(path.name, report[path.name])

    meta = {
        # Lessons in the app belong to one model: this tells them apart.
        "id": args.run,
        # For the download bar: a compressed download does not say how big the file is.
        "bytes": fp16.stat().st_size,
        "model": ckpt["model"],
        "input": {"name": "image", "size": size, "layout": "NCHW", "range": "0..1 RGB"},
        "outputs": {"logits": len(TARGETS), "embedding": int(ref_emb.shape[1])},
        "labels": TARGETS,
        "checks": report,
    }
    (out / "meta.json").write_text(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
