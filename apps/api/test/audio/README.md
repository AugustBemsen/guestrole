Tiny audio fixtures for the GR-38 voice tests (`voice.e2e-spec.ts`), made with ffmpeg from a 440 Hz sine:

- `voice-2s.mp3`, `voice-2s.m4a`: uploads.
- `recorded-2s.webm`, `recorded-2s.ogg`, `recorded-2s.mp4`: what browsers record with MediaRecorder (streamed, so
  the webm and mp4 have no duration header, like Chrome and Safari recordings).
- `with-video.webm`: a webm with a video track, which a voice slot must refuse.

WAV files are generated in the test, so any length can be tried.
