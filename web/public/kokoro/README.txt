Kokoro 82M v1.0 voice model files, served by this site so visitors' browsers do not depend on
Hugging Face or a CDN (those downloads started failing on 27 Dec 2026).

Model: Kokoro 82M by hexgrad, Apache 2.0 (https://huggingface.co/hexgrad/Kokoro-82M).
- onnx/model_quantized.onnx.part0 to part3: the 8 bit ONNX export of Kokoro v1.0 (92 MB), split in
  four because the host serves files of up to 25 MB. Its input is named input_ids and its output
  waveform, as kokoro-js expects. The worker (public/tts-worker.js) joins the parts.
- tokenizer.json, tokenizer_config.json, config.json: as published in onnx-community/Kokoro-82M-v1.0-ONNX.
- voices/*.bin: the English voices, as shipped in the kokoro-js 1.2.1 package (MIT).
ONNX Runtime Web files in /vendor/ort come from @huggingface/transformers 3.5.1 (Apache 2.0).
