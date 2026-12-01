import { sniffAudioType } from './audio.js';
import { sniffImageType } from './evidence-ocr.js';

const bytes = (...parts: (string | number[])[]) =>
  Buffer.concat(
    parts.map((part) =>
      typeof part === 'string'
        ? Buffer.from(part, 'latin1')
        : Buffer.from(part),
    ),
  );
// ISO BMFF ftyp 상자: 크기 4바이트 + 'ftyp' + 주 브랜드
const ftyp = (brand: string) => bytes([0, 0, 0, 0x20], 'ftyp', brand, 'body');

describe('녹음 형식 판별', () => {
  it('파일 앞부분으로 허용 형식을 알아본다', () => {
    expect(sniffAudioType(bytes([0x1a, 0x45, 0xdf, 0xa3], 'webm'))).toBe(
      'audio/webm',
    );
    for (const brand of ['M4A ', 'isom', 'mp41', 'mp42', 'iso5', 'dash'])
      expect(sniffAudioType(ftyp(brand))).toBe('audio/mp4');
    expect(sniffAudioType(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt '))).toBe(
      'audio/wav',
    );
    expect(sniffAudioType(bytes('ID3', [4, 0, 0]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes([0xff, 0xf3, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(sniffAudioType(bytes('OggS', [0, 2]))).toBe('audio/ogg');
  });

  it('사진·PDF·HEIC를 녹음으로 오인하지 않는다', () => {
    const images = [
      bytes([0xff, 0xd8, 0xff, 0xe0], 'jfif'),
      bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '),
      ...['heic', 'heix', 'mif1', 'msf1'].map(ftyp),
    ];
    for (const image of images) {
      expect(sniffImageType(image)).not.toBeNull();
      expect(sniffAudioType(image)).toBeNull();
    }
    // 오디오 브랜드는 사진으로도 받지 않는다.
    expect(sniffImageType(ftyp('M4A '))).toBeNull();
    expect(sniffAudioType(bytes('%PDF-1.7'))).toBeNull();
    // AAC(ADTS)는 레이어가 0이라 MP3가 아니다.
    expect(sniffAudioType(bytes([0xff, 0xf1, 0x50, 0x80]))).toBeNull();
    expect(sniffAudioType(bytes('plain text'))).toBeNull();
  });

  it('빈 버퍼나 너무 짧은 파일은 받지 않는다', () => {
    expect(sniffAudioType(Buffer.alloc(0))).toBeNull();
    expect(sniffAudioType(bytes([0xff]))).toBeNull();
    expect(sniffAudioType(bytes([0x1a, 0x45, 0xdf]))).toBeNull();
    expect(sniffAudioType(bytes([0, 0, 0, 0x20], 'ftyp'))).toBeNull();
  });
});
