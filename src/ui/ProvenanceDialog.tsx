'use client';
/**
 * H5 출처 정보(C2PA) 설정·확인: 기본으로 넣을지, 작성자 이름, 서명 인증서(이 컴퓨터가 만든 것 또는 가져온 것),
 * 그리고 MP4 파일 하나를 골라 들어 있는 출처 정보를 읽고 해시·서명을 확인한다.
 */
import { useEffect, useState } from 'react';
import { Dialog } from './Dialog';
import { useApp } from './appStore';
import { kv } from '@/storage/db';
import { readC2pa, SOURCE_TYPE, type ProvenanceReport } from '@/export/c2pa';
import { savedIdentity, setIdentity, signingIdentity } from '@/export/provenance';
import { createIdentity, fingerprint, importIdentity, type SigningIdentity } from '@/export/x509';
import { APP_NAME } from '@/appInfo';

const pem = (der: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der)).replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;

const SOURCE_LABEL: Record<string, string> = {
  [SOURCE_TYPE.composite]: '촬영 미디어를 편집해 합성',
  [SOURCE_TYPE.compositeAi]: '생성형 AI 미디어가 섞인 합성',
  [SOURCE_TYPE.ai]: '생성형 AI',
};

export function ProvenanceDialog() {
  const app = useApp();
  const prov = app.prefs.provenance;
  const [id, setId] = useState<SigningIdentity | null>(null);
  const [fp, setFp] = useState('');
  const [chainPem, setChainPem] = useState('');
  const [keyPem, setKeyPem] = useState('');
  const [msg, setMsg] = useState('');
  const [report, setReport] = useState<ProvenanceReport | null>(null);
  const [checking, setChecking] = useState(false);

  const refresh = async () => {
    const x = (await savedIdentity()) ?? (await signingIdentity());
    setId(x);
    setFp(x?.chain[0] ? await fingerprint(x.chain[0]) : '');
  };
  useEffect(() => { void refresh(); }, []);

  const setPrefs = (p: Partial<typeof prov>) => {
    const prefs = { ...app.prefs, provenance: { ...prov, ...p } };
    app.set({ prefs });
    void kv.set('prefs', prefs);
  };

  const renew = async () => {
    await setIdentity(await createIdentity(`${APP_NAME} 이 컴퓨터`));
    setMsg('새 서명 인증서를 만들었습니다.');
    await refresh();
  };
  const doImport = async () => {
    try {
      await setIdentity(await importIdentity(chainPem, keyPem));
      setMsg('인증서를 가져왔습니다. 다음 내보내기부터 이 인증서로 서명합니다.');
      setChainPem(''); setKeyPem('');
      await refresh();
    } catch (e) { setMsg(`가져오지 못했습니다: ${(e as Error).message}`); }
  };
  const saveRoot = () => {
    if (!id) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([id.chain.map(pem).join('')], { type: 'application/x-pem-file' }));
    a.download = 'rea-c2pa-chain.pem';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  };
  const check = async (f: File | undefined) => {
    if (!f) return;
    setChecking(true);
    setReport(await readC2pa(f));
    setChecking(false);
  };

  return (
    <Dialog title="출처 정보 (C2PA)" width={600}>
      <p className="muted small">내보낸 MP4에 누가, 무엇으로 만들었는지와 생성형 AI 미디어를 썼는지를 서명해 넣습니다(C2PA 공개 규격, Content Credentials). 다른 확인 도구에서도 읽을 수 있습니다.</p>
      <label className="field inline"><input data-testid="prov-enabled" type="checkbox" checked={prov.enabled} onChange={(e) => setPrefs({ enabled: e.target.checked })} /><span>MP4로 내보낼 때 기본으로 넣기</span></label>
      <label className="field">작성자(비우면 넣지 않음)
        <input data-testid="prov-author" value={prov.author} placeholder="이름 또는 팀" onChange={(e) => setPrefs({ author: e.target.value })} />
      </label>

      <h3>서명 인증서</h3>
      {id ? (
        <p className="small" data-testid="prov-identity" data-imported={String(!!id.imported)}>
          {id.name} · 지문 <span className="mono">{fp}</span> · {new Date(id.createdAt).toLocaleDateString()}
          {!id.imported && <span className="muted"> · 이 컴퓨터가 만든 인증서라 다른 도구에서는 &quot;신뢰 목록에 없음&quot;으로 보입니다(내용·위조 확인은 됩니다).</span>}
        </p>
      ) : <p className="muted small">만드는 중…</p>}
      <div className="row gap">
        <button data-testid="prov-renew" onClick={() => void renew()}>새로 만들기</button>
        <button data-testid="prov-save-chain" disabled={!id} onClick={saveRoot}>인증서 사슬 저장(.pem)</button>
      </div>
      <details>
        <summary>내 인증서 가져오기(ECDSA P-256)</summary>
        <label className="field">인증서 사슬 PEM(서명 인증서 먼저)<textarea data-testid="prov-chain" rows={3} value={chainPem} onChange={(e) => setChainPem(e.target.value)} /></label>
        <label className="field">개인 키 PEM(PKCS#8)<textarea data-testid="prov-key" rows={3} value={keyPem} onChange={(e) => setKeyPem(e.target.value)} /></label>
        <button data-testid="prov-import" disabled={!chainPem || !keyPem} onClick={() => void doImport()}>가져오기</button>
      </details>
      {msg && <p className="small" role="status" data-testid="prov-message">{msg}</p>}

      <h3>파일 확인</h3>
      <input data-testid="prov-check-input" type="file" accept="video/mp4,.mp4,.mov" aria-label="출처 정보를 확인할 MP4 파일" onChange={(e) => void check(e.target.files?.[0])} />
      {checking && <p className="muted small">확인하는 중…</p>}
      {report && (
        <div className="small" data-testid="prov-report" data-found={String(report.found)} data-hash={String(!!report.hashOk)} data-signature={String(!!report.signatureOk)}>
          {!report.found ? <p>{report.error ? `읽지 못했습니다: ${report.error}` : '출처 정보가 없습니다.'}</p> : (
            <ul>
              <li>내용 일치: {report.hashOk ? '예(만든 뒤 바뀌지 않음)' : '아니오(만든 뒤 바뀜)'}</li>
              <li>서명: {report.signatureOk ? `맞음 · ${report.signer ?? ''}` : '맞지 않음'}</li>
              {report.title && <li>제목: {report.title}</li>}
              {report.generator && <li>만든 프로그램: {report.generator}</li>}
              {report.author && <li>작성자: {report.author}</li>}
              {report.actions?.map((a, i) => (
                <li key={i} data-testid="prov-action" data-source={a.digitalSourceType ?? ''}>
                  {a.action === 'c2pa.created' ? '만듦' : a.action === 'c2pa.edited' ? '편집' : a.action}
                  {a.digitalSourceType ? ` · ${SOURCE_LABEL[a.digitalSourceType] ?? a.digitalSourceType}` : ''}
                  {a.description ? ` · ${a.description}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="row gap" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button onClick={() => app.setDialog(null)}>닫기</button>
      </div>
    </Dialog>
  );
}
