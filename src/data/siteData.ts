export const siteConfig = {
  name: 'Clark Peng',
  wordmark: 'CLARK PENG',
  website: 'https://clarkpeng.com',
  resumeUrl: '/files/ClarkPengResearchResume.pdf',
  avatarUrl: '/images/clark-peng-profile.jpg',
  ogImageUrl: '/images/desk-og.jpg',
};

export const socialLinks = [
  {
    label: 'X',
    href: 'https://x.com/clarkipeng',
  },
  {
    label: 'LinkedIn',
    href: 'https://www.linkedin.com/in/clarkpeng',
  },
  {
    label: 'Scholar',
    href: 'https://scholar.google.com/citations?user=H2pCsDkAAAAJ&hl=en',
  },
  {
    label: 'GitHub',
    href: 'https://github.com/clarkipeng',
  },
  {
    label: 'Kaggle',
    href: 'https://kaggle.com/werus23',
  },
  {
    label: 'Itch.io',
    href: 'https://werus23.itch.io',
  },
];

export const navigation = [
  { label: 'Home', href: '/' },
  { label: 'Papers', href: '/publications' },
  { label: 'Resume', href: '/resume' },
];

export const aboutParagraphs = [
  'At Catapult (YC S26), I built the platform behind its 30 multiplayer browser games and the first version of Music Arena, where AI models make music in FL Studio and people vote. Before that, I worked at Camfer on text-to-CAD models, LLM post-training and mid-training, and CAD tools.',
  'My research is on evaluating and training generative models. I co-first-authored VideoPhy-2, a benchmark for physics in generated videos, contributed to DialectGen, and train mixture-of-experts models for cross-lingual alignment at UCLA NLP.',
  'Outside of that, I co-run ACM AI at UCLA and build graphics and simulation projects.',
];


export const portfolioProjects = [
  {
    title: 'Catapult',
    description: 'A browser platform of 30 real-time multiplayer games you play with friends.',
    year: '2026',
    links: [
      { label: 'Website', href: 'https://playcatapult.io' },
    ],
  },
  {
    title: 'Music Arena',
    description: 'An arena where AI models make music in FL Studio and people vote on the better take; I built the first version and the FL Studio engine behind it.',
    year: '2026',
    links: [
      { label: 'Website', href: 'https://musicarena.io' },
    ],
  },
  {
    title: '3D Slime Simulation',
    description: 'A real-time 3D slime mold simulation that grows dense, branching organic patterns.',
    year: '2025',
    links: [
      { label: 'Repository', href: 'https://github.com/clarkipeng/SlimeSim3D/' },
      { label: 'Video', href: 'https://youtu.be/nurGFZYDcag' },
    ],
  },
  {
    title: '4D Suika',
    description: 'A playable 4D puzzle game that makes impossible geometry feel tangible.',
    year: '2025',
    links: [
      { label: 'Repository', href: 'https://github.com/clarkipeng/4dsuika' },
      { label: 'Itch.io', href: 'https://werus23.itch.io/4d-suika' },
    ],
  },
  {
    title: 'Sine Oculus',
    description: 'A 72-hour game jam game played in the dark: tapping your stick sends out sound that draws the room.',
    year: '2025',
    links: [
      { label: 'Itch.io', href: 'https://lanzalot.itch.io/sine-oculus' },
    ],
  },
  {
    title: 'RL Arm Targeting Agent',
    description: 'A small physics scene where a learned arm picks up objects and throws them at targets.',
    year: '2022',
    links: [
      { label: 'Repository', href: 'https://github.com/clarkipeng/RLHandTargetProject' },
    ],
  },
  {
    title: 'Raytracer from Scratch',
    description: 'My first renderer, written from scratch.',
    year: '2022',
    links: [
      { label: 'Repository', href: 'https://github.com/clarkipeng/RayTraceModel' },
    ],
  },
];

export const publications = [
  {
    title: 'VideoPhy-2: A Challenging Action-Centric Physical Commonsense Evaluation in Video Generation',
    authors: 'Hritik Bansal, Clark Peng, Yonatan Bitton, Roman Goldenberg, Aditya Grover, Kai-Wei Chang',
    venue: 'ICLR 2026; Best Paper at ICML 2025 World Models Workshop',
    date: '2026-04-26',
    paperUrl: 'https://arxiv.org/abs/2503.06800',
    abstract: 'A benchmark for whether generated videos obey everyday physical cause and effect.',
  },
  {
    title: 'Cross-Lingual Alignment for Decoder-Only Models using MoE Routers',
    authors: 'Lucas Bandarkar, Clark Peng, Ahmed Haj Ahmed, Aditi Khandelwal, Nanyun Peng',
    venue: 'arXiv 2026',
    date: '2026-10-01',
    paperUrl: 'https://arxiv.org/abs/2610.01921',
    abstract: 'Aligning languages inside decoder-only LLMs by matching their mixture-of-experts router outputs, which improves multilingual performance.',
  },
  {
    title: 'DialectGen: Benchmarking and Improving Dialect Robustness in Multimodal Generation',
    authors: 'Yu Zhou, Sohyun An, Haikang Deng, Da Yin, Clark Peng, Cho-Jui Hsieh, Kai-Wei Chang, Nanyun Peng',
    venue: 'ResponsibleFM @ NeurIPS 2025',
    date: '2025-10-16',
    paperUrl: 'https://arxiv.org/abs/2510.14949',
    abstract: 'A study of how image and video models handle English dialects, plus ways to make them fairer.',
  },
  {
    title: 'Variable-Rate Harmonic-Percussive Time-Scale Modification with Real-Time Playback in Python',
    authors: 'Sayema Lubis, Clark Peng, Jared Carreño, TJ Tsai',
    venue: 'arXiv 2026',
    date: '2026-07-20',
    paperUrl: 'https://arxiv.org/abs/2609.18999',
    abstract: 'Real-time audio time stretching in Python, with a playback rate that can change every frame to follow a live performer.',
  },
  {
    title: 'Boundary Density Likelihood for Direct Event-Time Supervision',
    authors: 'Clark Peng, Tolga Dincer',
    venue: 'arXiv 2024',
    date: '2024-08-23',
    paperUrl: 'https://arxiv.org/abs/2408.12792',
    abstract: 'A way to find event boundaries by predicting where changes are most likely to happen.',
  },
];

export const experience = [
  {
    id: 1,
    role: 'Co-founder and CTO',
    company: 'Catapult (YC S26)',
    companyUrl: 'https://playcatapult.io/',
    location: 'San Francisco, CA',
    period: 'Jun 2026 - Present',
    description: 'Built the real-time platform behind Catapult\'s 30 games and the first version of Music Arena.',
    tags: ['Product Engineering', 'Games', 'Systems'],
  },
  {
    id: 2,
    role: 'Software Engineering Intern',
    company: 'Camfer (YC S24)',
    companyUrl: 'https://camfer.dev',
    location: 'San Francisco, CA',
    period: 'Aug 2025 - Dec 2025',
    description: 'Mid/post-trained Qwen2.5-VL and Qwen3-VL for instruction following; built synthetic-data pipelines and a CAD replay layer.',
    tags: ['Multimodal ML', 'CAD', 'Infrastructure'],
  },
  {
    id: 3,
    role: 'Student Researcher',
    company: 'UCLA NLP Group',
    companyUrl: 'https://web.cs.ucla.edu/~kwchang/members/',
    location: 'Los Angeles, CA',
    period: 'Oct 2024 - Present',
    description: 'Routing-alignment training on MoE models; VideoPhy-2 data pipeline and evaluator; DialectGen.',
    tags: ['MoE Training', 'Evaluation', 'Research'],
  },
  {
    id: 4,
    role: 'Technical Intern',
    company: 'Scale AI',
    location: 'Los Angeles, CA',
    period: 'Nov 2024 - Aug 2025',
    description: 'Expert competitive-programming data for frontier labs; judges and rubrics for RL evaluation of coding agents.',
    tags: ['LLM Data', 'Competitive Programming', 'Docker'],
  },
  {
    id: 5,
    role: 'Research Intern',
    company: 'HMC Music Retrieval Lab',
    companyUrl: 'https://sites.google.com/g.hmc.edu/hmc-mir',
    location: 'Claremont, CA',
    period: 'Jun 2025 - Aug 2025',
    description: 'Developed self-distillation and DPO adaptation methods for MusicGen steering.',
    tags: ['Music AI', 'DPO', 'Mechanistic Interpretability'],
  },
];


export const leadership = [
  {
    id: 1,
    title: 'UCLA ACM AI',
    role: 'Co-President',
    period: 'Nov 2025 - Present',
    description: 'Run an 800-member community and 40-officer team across research tracks, ML hackathons, and events drawing thousands of participants; secured club sponsors.',
  },
  {
    id: 2,
    title: 'Kaggle Competitions',
    role: 'Top 1% Competitor, 5+ Gold Notebooks (20k+ Forks)',
    period: '2023 - 2025',
    description: 'Published notebooks and methods that other competitors used.',
  },
  {
    id: 3,
    title: 'ICPC',
    role: 'SoCal Regional Top 10',
    period: 'Nov 2024',
    description: 'Competed in ICPC and USACO with a focus on algorithms and problem solving.',
  },
];

