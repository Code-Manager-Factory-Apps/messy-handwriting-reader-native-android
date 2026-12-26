# Bundled recognition artifacts

- Project: [PleIAs/Pleias-OCR](https://huggingface.co/PleIAs/Pleias-OCR)
- Pinned repository revision: `62cdc1b3e666d80e03c27183315808670ab22a9c`
- Model family: Pleias-OCR v2, FP32 ONNX handwriting specialist for Latin lines (`rec_hw_latin`)
- Model card declares MIT for the code and weights; license text is included as `LICENSE`.
- Training described by the model card: synthetic document training. The model card lists specialized handwriting modules as `rec_hw_latin` and `linenet_v4`; this slice uses the recognizer and a deterministic horizontal projection segmenter.
- Upstream files: `onnx/rec_hw_latin.onnx`, `onnx/vocabs.json` (`hw_latin` entry). `hw_latin_vocab.json` is the extracted vocabulary for this recognizer.

SHA-256:

| File | SHA-256 |
| --- | --- |
| `rec_hw_latin.onnx` | `aac8821e08f16c465e492ca8c74e2a19ef1a99d6713c1f4f8fe90b3303aeb87f` |
| `hw_latin_vocab.json` | `c7c4dd62b07e8991701e99020296737cbcf1fe202913d8e5c08b2f1be0ab7d7d` |

The 35.4 MB model is loaded lazily by the session factory. The inference implementation expects the ONNX Runtime Web package configured for WASM with local assets and no remote execution provider. This slice does not vendor that runtime because dependency and lockfile ownership belongs to the integration slice.
