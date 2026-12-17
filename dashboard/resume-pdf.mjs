const pdfAssets = folder => new URL('./node_modules/pdfjs-dist/' + folder + '/', import.meta.url).href;

import { ResumePdfError } from './resume-format.mjs';
export { ResumePdfError };

export async function extractPdfText(bytes) {
  if (!bytes || !Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) {
    throw new ResumePdfError('请选择有效的 PDF 简历。');
  }
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch {
    throw new ResumePdfError('PDF 文字提取组件未安装，请重新运行看板安装依赖。');
  }
  let task;
  try {
    task = pdfjs.getDocument({
      data: Uint8Array.from(bytes),
      cMapUrl: pdfAssets('cmaps'),
      standardFontDataUrl: pdfAssets('standard_fonts'),
      useWorkerFetch: false,
      isEvalSupported: false,
      disableFontFace: true,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    });
    const pdf = await task.promise;
    const pages = [];
    const unreadablePages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const { items } = await page.getTextContent();
      let text = '';
      for (const item of items) {
        if (typeof item.str === 'string') text += item.str + (item.hasEOL ? '\n' : '');
      }
      text = text.replace(/\u0000/g,'').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
      if (/[\p{L}\p{N}]/u.test(text)) pages.push(text);
      else unreadablePages.push(index);
      page.cleanup();
    }
    if (!pages.length) throw new ResumePdfError('PDF 没有可提取的文字。可让求职助手识别图像，核对后补入正文。');
    return { content: pages.join('\n\n'), pageCount: pdf.numPages, unreadablePages };
  } catch (error) {
    if (error instanceof ResumePdfError) throw error;
    if (error.name === 'PasswordException') throw new ResumePdfError('请先解锁 PDF，再导入正文。');
    throw new ResumePdfError('无法读取这份 PDF，请核对原件或直接粘贴正文。');
  } finally {
    await task?.destroy().catch(() => {});
  }
}
