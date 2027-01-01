#!/usr/bin/env python3
"""Record the navigation prompts with a neural voice (Piper models run by sherpa-onnx) into app/voice/<name>/*.mp3.
Usage: python3 tools/voice.py <dir with the unpacked vits-piper-ru_RU-* models> app/voice"""
import os, subprocess, sys
import numpy as np
import sherpa_onnx, soundfile as sf
src, out = sys.argv[1], sys.argv[2]
NUM = {100: 'сто', 150: 'сто пятьдесят', 200: 'двести', 250: 'двести пятьдесят', 300: 'триста'}
TURN = {'l': 'налево', 'r': 'направо', 'u': 'разворот'}
PHRASES = {'go': 'Поехали!', 'reroute': 'Маршрут перестроен.', 'parked': 'Ты у парковки. Дальше пешком.', 'arrived': 'Ты на месте.',
           'topark': 'Веду к ближайшей парковке.', 'near-l': 'Поверни налево.', 'near-r': 'Поверни направо.', 'near-u': 'Развернись.'}
for d, word in NUM.items():
    for k, turn in TURN.items():
        PHRASES[f'far-{d}-{k}'] = f'Через {word} метров {turn}.'
# Denis and Dmitri were trained on recordings released into the public domain (CC0, NabuCasa voice-datasets)
for name in ['denis', 'dmitri']:
    m = f'{src}/vits-piper-ru_RU-{name}-medium'
    tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=f'{m}/ru_RU-{name}-medium.onnx', tokens=f'{m}/tokens.txt', data_dir=f'{m}/espeak-ng-data'), num_threads=2)))
    os.makedirs(f'{out}/{name}', exist_ok=True)
    total = 0
    for key, text in PHRASES.items():
        audio = tts.generate(text, sid=0, speed=1.0)
        wav = f'/tmp/voice/{name}-{key}.wav'
        sf.write(wav, np.asarray(audio.samples, dtype=np.float32), int(audio.sample_rate), subtype='PCM_16')
        mp3 = f'{out}/{name}/{key}.mp3'
        # trim the silence at both ends, even out the loudness, small mono mp3
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-af',
                        'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5,apad=pad_dur=0.12',
                        '-ac', '1', '-ar', '24000', '-b:a', '48k', mp3], check=True)
        total += os.path.getsize(mp3)
    print(name, len(PHRASES), 'clips', round(total / 1024), 'KB')
