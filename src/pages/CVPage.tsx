import { ArrowUpRight } from 'lucide-react';
import { siteConfig } from '../data/siteData';
import { getButtonClass, pageBackground } from '../data/theme';

const CVPage = () => (
  <main className={`w-full grow ${pageBackground}`}>
    <section className="mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-[980px] items-center justify-center px-5 pb-14 sm:px-16 sm:pb-6 sm:pt-4 xl:px-8">
      <iframe
        src={`${siteConfig.resumeUrl}#view=FitH&navpanes=0`}
        loading="lazy"
        title="Clark Peng Resume"
        className="hidden h-full w-full rounded-sm border border-black/10 bg-white sm:block dark:border-white/15"
      />
      {/* Phones render PDFs in iframes as a single page, so link to the file instead. */}
      <a href={siteConfig.resumeUrl} className={`${getButtonClass('primary')} gap-2 font-medium sm:hidden`}>
        Open resume (PDF)
        <ArrowUpRight size={16} aria-hidden="true" />
      </a>
    </section>
  </main>
);

export default CVPage;
