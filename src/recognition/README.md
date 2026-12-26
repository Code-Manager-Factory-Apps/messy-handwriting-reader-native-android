# Offline handwriting reader

`recognizeImage` is a worker-side page function. It runs a bundled PleIAs Latin handwritten line recognizer through an injected ONNX Runtime Web session factory, segments lines with grayscale row projections, greedily decodes CTC output, and maps each decoded word to a source-image rectangle. It reads no remote service. The model weights and provenance are under `app/public/models/pleias-ocr-v2/`.

The integration owner must add and pin `onnxruntime-web`, build a worker-only factory that creates an `InferenceSession` from the passed local model URL with `executionProviders: ['wasm']`, set `ort.env.wasm.wasmPaths` to local packaged assets, and use one worker per recognition job. Do not fetch a CDN runtime. `Session.run` must expose model input/output names in ONNX order. The recognizer model takes `[1,1,64,width]` float pixels and `[1]` int64 pixel width, returning logits and valid CTC length.

Pass upright image pixels after any capture crop/rotation transform. Cancellation is checked between lines and immediately after each inference; an already-running ONNX call is discarded on cancellation but may finish its current computation first. Returned boxes use the dimensions of the internally capped upright image (max side 1800); scale them back to the source image if the caller supplied a larger image. Keep job cancellation wired to `AbortController`; stale worker results must be discarded by the caller.

The included confidence cutoffs (flag below 0.62, abstain below 0.24) are conservative starting values only. They are **not calibrated**: confidence is the mean maximum CTC frame posterior for emitted characters and is not a probability that the complete word is correct. Do not describe the thresholds as measured until annotated held-out handwritten photos are evaluated. Blank pages return no lines; nonblank lines with no decoded characters return `[Unreadable]`.

## Known limits

- Current line segmentation uses horizontal ink projections. It works best on separated, roughly horizontal writing; touching lines, curved baselines, columns and large shadows need the bundled specialist line detector or preprocessing.
- This bundle is Latin only. It has not been evaluated on the app demo or unseen phone photos in this empty integration lane.
- No phone latency or peak-memory measurement has been collected here. Measure these after runtime integration on a representative low-memory phone, with cold model load separated from warm-page runs.
