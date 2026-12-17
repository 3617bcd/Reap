# M9 B8 시험 자료: 카메라 4대(회색 밝기로 앵글 구분), 같은 현장 소리를 0.5초씩 늦게 녹음
import numpy as np, subprocess, wave, os, sys
out = sys.argv[1]
sr = 48000
rng = np.random.default_rng(9)
T = 14.0
master = np.zeros(int(T*sr), np.float32)
t = 0.3
while t < T - 0.2:
    i = int(t*sr); n = int(0.012*sr)
    master[i:i+n] += (rng.standard_normal(n) * np.exp(-np.arange(n)/(0.003*sr))).astype(np.float32) * 0.6
    t += rng.uniform(0.15, 0.9)
grays = [60, 110, 160, 210]
for k in range(4):
    o = 0.5*k
    seg = master[int(o*sr):int((o+8.0)*sr)].copy()
    seg += (rng.standard_normal(seg.size)*0.01).astype(np.float32)
    seg += (0.03*np.sin(2*np.pi*(220+110*k)*np.arange(seg.size)/sr)).astype(np.float32)
    pcm = (np.clip(seg, -1, 1)*32767).astype('<i2')
    wav = f'/home/claude/gen/mc{k+1}.wav'
    with wave.open(wav, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(pcm.tobytes())
    g = grays[k]
    hexc = '0x%02x%02x%02x' % (g, g, g)
    subprocess.run(['ffmpeg','-y','-loglevel','error','-f','lavfi','-i',f'color=c={hexc}:s=640x360:r=30:d=8',
        '-i', wav, '-c:v','libx264','-pix_fmt','yuv420p','-g','30','-c:a','aac','-b:a','96k','-shortest',
        '-movflags','+faststart', os.path.join(out, f'mc-cam{k+1}.mp4')], check=True)
print('ok')
