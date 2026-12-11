/**
 * What Jack knows about each kind of website and phone app: the pages people expect, what goes in
 * each one, the tone, fonts and colours that suit it, and the mistakes to avoid. The planner and the
 * builder both read this, and the stand-in model (no provider key) renders from it, so a bakery, a
 * blog and a law firm never come out looking like the same template.
 */
export type Fonts = 'serif' | 'sans' | 'rounded' | 'mono';
export type HeroLayout = 'split' | 'center' | 'left-visual' | 'poster';
export type PageKind =
  | 'about'
  | 'contact'
  | 'menu'
  | 'pricing'
  | 'gallery'
  | 'posts'
  | 'shop'
  | 'steps'
  | 'faq'
  | 'reviews'
  | 'services'
  | 'team'
  | 'listings'
  | 'events'
  | 'generic';

export type Row = [string, string, string];
type Color = [string, string];

export interface PagePlan {
  name: string;
  what: string;
  kind: PageKind;
  /** The blocks inside the page, in order, in plain words. */
  sections: string[];
}

export interface Playbook {
  id: string;
  label: string;
  /** Words in the person's request that point to this kind of site. */
  match: RegExp;
  summary: (name: string) => string;
  audience: string;
  goal: string;
  features: string[];
  pages: PagePlan[];
  hero: { eyebrow: string; h1: string; cta: string; second: string; layouts: HeroLayout[] };
  /** Ready colour sets [background, main, second, text]; one is picked per project. */
  palettes: { mood: string; colors: [Color, Color, Color, Color] }[];
  fonts: Fonts[];
  style: string;
  /** What every site of this kind needs, and what to avoid: shown to the builder. */
  must: string[];
  avoid: string[];
  /** Example content in the stand-in builder (real models write their own). */
  rows?: Row[];
  works?: [string, string][];
  posts?: [string, string, string, string][];
  products?: Row[];
  plans?: [string, string, string, string[]][];
  quotes?: [string, string][];
  faqs?: [string, string][];
  team?: [string, string][];
  hours?: string;
  emoji: string;
}

const P = (name: string, what: string, kind: PageKind, sections: string[]): PagePlan => ({
  name,
  what,
  kind,
  sections,
});
const HOME = (what: string, sections: string[]) => P('Home', what, 'generic', sections);
const CONTACT = (what: string, sections: string[] = ['Short form', 'Contact details']) =>
  P('Contact', what, 'contact', sections);
const ABOUT = (what: string, sections: string[] = ['Story', 'Three facts']) =>
  P('About', what, 'about', sections);

const QUOTES: [string, string][] = [
  ['“Exactly what I hoped for, and so easy.”', 'Amira K.'],
  ['“Friendly, quick and a joy from start to finish.”', 'Daniel R.'],
  ['“I tell everyone about it. Highly recommended.”', 'Sofia M.'],
];
const FAQS: [string, string][] = [
  ['How do I get started?', 'Send a short message from the contact section and we will reply the same day.'],
  ['How long does it take?', 'Most requests are done within a few days, and we tell you the date up front.'],
  ['Can I change my mind later?', 'Yes. Tell us what you would like different and we will update it.'],
];

export const PLAYBOOKS: Playbook[] = [
  {
    id: 'bakery',
    label: 'Bakery or cafe',
    match:
      /\bbak+(?:er|ery|ing)\w*|\bcake|\bbread|\bpastr|\bcupcake|\bdessert|\bpatisserie|\bdonut|\bcookie|\bcafe\b|\bcoffee|\btea\b|\bbrunch|\bchocolat/i,
    summary: (n) =>
      `${n} is a neighbourhood bakery making bread, pastries and cakes from scratch every morning.`,
    audience: 'Neighbours and visitors who love fresh bread, pastries and custom cakes',
    goal: 'Order a cake or drop in for something fresh',
    features: [
      'Fresh bread and pastries every morning',
      'Custom cakes for birthdays and weddings',
      'Order ahead and skip the queue',
    ],
    pages: [
      HOME('A warm welcome, today’s bakes and one button to order', [
        'Hero with order button',
        'Today’s bakes card',
        'Opening hours strip',
      ]),
      P('Menu', 'Breads, pastries and cakes, with prices', 'menu', ['Price list by item', 'Allergy note']),
      ABOUT('The bakers, the recipes and why they bake'),
      CONTACT('Order a cake, find the shop and opening hours', ['Cake order form', 'Address and hours']),
    ],
    hero: {
      eyebrow: 'Baked fresh every morning',
      h1: 'Warm bread and <em>sweet mornings</em>',
      cta: 'Order now',
      second: 'See the menu',
      layouts: ['split', 'left-visual', 'poster'],
    },
    palettes: [
      {
        mood: 'warm, friendly and a little playful',
        colors: [
          ['Cream', '#fff7ec'],
          ['Berry', '#c2255c'],
          ['Honey', '#f5a524'],
          ['Cocoa', '#3b2a24'],
        ],
      },
      {
        mood: 'cosy and rustic',
        colors: [
          ['Flour', '#fbf5ea'],
          ['Crust', '#b45309'],
          ['Wheat', '#e5b567'],
          ['Rye', '#2b1d12'],
        ],
      },
      {
        mood: 'soft and pastel',
        colors: [
          ['Icing', '#fff5f7'],
          ['Rose', '#e0527a'],
          ['Pistachio', '#9bd1a8'],
          ['Plum', '#3a2230'],
        ],
      },
    ],
    fonts: ['serif', 'rounded'],
    style: 'Soft rounded shapes, big friendly serif headlines, warm photography feel and generous spacing',
    must: [
      'A price list with real-looking items',
      'Opening hours and address within one tap',
      'A clear way to order or place a custom order',
      'Allergy information',
    ],
    avoid: ['Tech words', 'Stock “how it works” steps', 'Cold blue colours'],
    rows: [
      ['Sourdough loaf', 'Slow-risen, crackly crust, soft inside', '$7'],
      ['Butter croissant', 'Flaky, golden and still warm at 8am', '$3.50'],
      ['Chocolate babka', 'Dark chocolate and a pinch of sea salt', '$9'],
      ['Seasonal fruit tart', 'Whatever is ripe this week', '$6.50'],
      ['Cinnamon roll', 'Soft, sticky and big enough to share', '$4.50'],
      ['Celebration cake', 'Made to order, serves 8 to 12', '$42'],
    ],
    quotes: [
      ['“The croissants are unreal. We go every Saturday.”', 'Maya T.'],
      ['“They made our wedding cake and everyone asked for the recipe.”', 'Chris and Lena'],
      ['“Best sourdough in the neighbourhood, hands down.”', 'Omar H.'],
    ],
    hours: 'Tue–Sun, 7:00–17:00',
    emoji: '🥐',
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    match:
      /\brestaurant|\bres?t[au]{1,3}r[ae]nt|\bpizza|\bburger|\bgrill|\bbistro|\bdiner|\bfood\b|\bkitchen|\bcatering|\bsushi|\bbar\b|\bbbq|\bsteak/i,
    summary: (n) => `${n} serves honest, seasonal food made from scratch in a warm, welcoming room.`,
    audience: 'Locals and visitors looking for a relaxed, delicious meal',
    goal: 'Book a table or order a meal',
    features: ['A seasonal menu cooked from scratch', 'Easy table booking', 'Catering for groups and events'],
    pages: [
      HOME('A mouth-watering welcome and a button to book a table', [
        'Hero with book button',
        'Signature dishes',
        'Opening hours',
      ]),
      P('Menu', 'Starters, mains and desserts, with prices', 'menu', [
        'Courses with prices',
        'Dietary labels',
      ]),
      ABOUT('The kitchen, the cooks and the story'),
      CONTACT('Book a table, find us and opening hours', ['Booking form', 'Address, phone and hours']),
    ],
    hero: {
      eyebrow: 'Cooked to order, shared at the table',
      h1: 'Good food, <em>good company</em>',
      cta: 'Book a table',
      second: 'See the menu',
      layouts: ['poster', 'split', 'left-visual'],
    },
    palettes: [
      {
        mood: 'cosy, bold and appetising',
        colors: [
          ['Espresso', '#1f1612'],
          ['Ember', '#e4572e'],
          ['Saffron', '#f2b134'],
          ['Cream', '#f6ece0'],
        ],
      },
      {
        mood: 'fresh and Mediterranean',
        colors: [
          ['Linen', '#faf6ee'],
          ['Olive', '#5a6b2a'],
          ['Tomato', '#d9482b'],
          ['Charcoal', '#22201b'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'Rich, appetising colour, big serif headlines, menu laid out like a printed card',
    must: [
      'A real-looking menu with prices',
      'A booking or order button in the header',
      'Address, phone and opening hours',
      'Dietary labels',
    ],
    avoid: ['Generic feature grids', 'Software language'],
    rows: [
      ['Burrata and tomatoes', 'Basil oil, grilled bread', '$12'],
      ['Wood-fired margherita', 'San Marzano, mozzarella, basil', '$14'],
      ['Slow-braised short rib', 'Creamy polenta, red wine jus', '$26'],
      ['Catch of the day', 'Lemon butter, seasonal greens', '$24'],
      ['Wild mushroom risotto', 'Parmesan, thyme, truffle oil', '$19'],
      ['Warm chocolate fondant', 'Vanilla ice cream', '$9'],
    ],
    hours: 'Daily, 12:00–22:30',
    emoji: '🍝',
  },
  {
    id: 'blog',
    label: 'Blog or magazine',
    match: /\bblog|\bjournal|\bmagazine|\bnewsletter|\barticles?\b|\bwriter|\bwriting|\bnews\b|\bpodcast/i,
    summary: (n) => `${n} is a blog of short, honest posts, written to be read in a few minutes.`,
    audience: 'Curious readers who like clear, honest writing on a topic they care about',
    goal: 'Read the latest posts and come back for more',
    features: ['New posts every week', 'Short, clear writing', 'Subscribe by email'],
    pages: [
      HOME('A short introduction and the newest post up front', [
        'Intro headline',
        'Featured post',
        'Subscribe box',
      ]),
      P('Posts', 'The latest articles, newest first', 'posts', ['Post list with date and reading time']),
      ABOUT('Who writes here and what it is about', ['Author note', 'Topics covered']),
      CONTACT('A short form to say hello or pitch an idea'),
    ],
    hero: {
      eyebrow: 'Stories, notes and ideas',
      h1: 'Writing that is <em>worth your time</em>',
      cta: 'Read the latest',
      second: 'About the author',
      layouts: ['center', 'left-visual'],
    },
    palettes: [
      {
        mood: 'thoughtful, warm and easy to read',
        colors: [
          ['Paper', '#faf6ef'],
          ['Terracotta', '#c2410c'],
          ['Sage', '#7a9e7e'],
          ['Ink', '#1c1917'],
        ],
      },
      {
        mood: 'quiet, editorial and sharp',
        colors: [
          ['Snow', '#fbfbfa'],
          ['Ink blue', '#1d4ed8'],
          ['Slate', '#64748b'],
          ['Black', '#111827'],
        ],
      },
    ],
    fonts: ['serif'],
    style: 'Narrow reading column, large serif type, quiet accents and lots of white space',
    must: [
      'A readable post list with dates and reading time',
      'A way to subscribe',
      'An author note that builds trust',
    ],
    avoid: ['Heavy graphics', 'Product-style cards', 'Pop-ups'],
    posts: [
      [
        'Five small habits that made me a calmer writer',
        'What actually changed when I stopped chasing big resolutions.',
        'Nov 28',
        '5 min',
      ],
      [
        'Why I keep a notebook for ideas I will never use',
        'A short defence of messy, unfinished thoughts.',
        'Nov 14',
        '4 min',
      ],
      [
        'The simplest way to start something new',
        'Make it small, make it today, tell one person.',
        'Oct 30',
        '3 min',
      ],
      ['What I read this month', 'Four books, two essays and one surprise.', 'Oct 12', '6 min'],
    ],
    emoji: '✍️',
  },
  {
    id: 'portfolio',
    label: 'Portfolio',
    match:
      /\bportfolio|\bphotograph|\bdesigner|\billustrat|\bartist|\bfreelanc|\bcreative|\bfilm|\bmusician|\bvideograph|\barchitect/i,
    summary: (n) => `${n} is a portfolio of selected projects, with a clear way to work together.`,
    audience: 'Clients and studios looking for a creative they can trust',
    goal: 'See the work and start a project together',
    features: [
      'A curated grid of recent projects',
      'A clear way to start a project',
      'Fast and easy to browse',
    ],
    pages: [
      HOME('A confident headline and the best piece of work', ['Big headline', 'Hero piece', 'Short intro']),
      P('Work', 'A grid of selected projects', 'gallery', ['Project grid with tags']),
      ABOUT('Who you are and how you work', ['Portrait and bio', 'Services and process']),
      CONTACT('A short form to start a project', ['Project brief form', 'Email and socials']),
    ],
    hero: {
      eyebrow: 'Selected work, open for projects',
      h1: 'Work that <em>speaks first</em>',
      cta: 'Start a project',
      second: 'See the work',
      layouts: ['poster', 'split'],
    },
    palettes: [
      {
        mood: 'bold, editorial and confident',
        colors: [
          ['Night', '#111114'],
          ['Violet', '#7c5cff'],
          ['Coral', '#ff7a59'],
          ['Snow', '#f4f4f6'],
        ],
      },
      {
        mood: 'clean, bright and gallery-like',
        colors: [
          ['Gallery', '#f7f7f5'],
          ['Black', '#18181b'],
          ['Signal', '#ef4444'],
          ['Ink', '#111111'],
        ],
      },
    ],
    fonts: ['sans', 'serif'],
    style: 'Large type, lots of space and big images that let the work lead',
    must: [
      'A project grid with titles and categories',
      'One clear call to start a project',
      'A short, personal about section',
    ],
    avoid: ['Busy backgrounds', 'Long paragraphs', 'Stock photos'],
    works: [
      ['Nordlys brand identity', 'Branding'],
      ['Harbour & Co. website', 'Web design'],
      ['Field notes, a photo series', 'Photography'],
      ['Lumen app screens', 'Product'],
      ['Atlas poster set', 'Print'],
      ['Wren packaging', 'Packaging'],
    ],
    emoji: '🎨',
  },
  {
    id: 'shop',
    label: 'Online shop',
    match:
      /\bshop\b|\bstore\b|\be-?commerce|\bboutique|\bmerch|\bproducts?\b|\bsell(?:ing)?\b|\bclothing|\bjewel|\bcandles?\b|\bfashion/i,
    summary: (n) =>
      `${n} is an online shop with a small, carefully chosen range, fast delivery and easy returns.`,
    audience: 'Shoppers who want well-made products and a smooth, trustworthy checkout',
    goal: 'Find something they love and order it',
    features: ['A carefully chosen range', 'Clear prices and fast delivery', 'Easy returns'],
    pages: [
      HOME('A bold welcome with this season’s favourites', [
        'Hero with shop button',
        'Featured products',
        'Delivery and returns strip',
      ]),
      P('Shop', 'Products to browse, with prices', 'shop', ['Product grid with Add buttons', 'Basket count']),
      ABOUT('The story behind the products'),
      CONTACT('Questions, orders and delivery details'),
    ],
    hero: {
      eyebrow: 'New this season',
      h1: 'Things you will <em>love to own</em>',
      cta: 'Shop now',
      second: 'Browse the shop',
      layouts: ['split', 'poster', 'left-visual'],
    },
    palettes: [
      {
        mood: 'fresh, clean and trustworthy',
        colors: [
          ['Snow', '#fafaf9'],
          ['Teal', '#0f766e'],
          ['Amber', '#f59e0b'],
          ['Ink', '#18181b'],
        ],
      },
      {
        mood: 'warm, handmade and honest',
        colors: [
          ['Oat', '#faf5ee'],
          ['Clay', '#b8512e'],
          ['Moss', '#6b7d4f'],
          ['Bark', '#2c211b'],
        ],
      },
    ],
    fonts: ['sans', 'serif'],
    style: 'Bright, clear product cards with prices up front, easy-to-tap buttons',
    must: [
      'Product cards with price and an Add button',
      'Delivery and returns information',
      'A basket indicator',
      'When the plan has a product page, cart, checkout or payment: each is its own page file and the whole flow works, from Add to cart to an order confirmation',
    ],
    avoid: ['Long essays', 'Hidden prices'],
    products: [
      ['Everyday tote', 'Heavy canvas, inside pocket', '$38'],
      ['Ceramic mug', 'Hand-glazed, holds 350ml', '$24'],
      ['Linen shirt', 'Relaxed fit, washed soft', '$72'],
      ['Notebook set', 'Three lay-flat notebooks', '$18'],
      ['Soy candle', 'Cedar and orange, 40-hour burn', '$28'],
      ['Wool throw', 'Warm, light, made to last', '$95'],
    ],
    emoji: '🛍️',
  },
  {
    id: 'wellness',
    label: 'Wellness, fitness or yoga',
    match:
      /\byoga|\bgym|\bfitness|\bspa\b|\bwellness|\bpilates|\bmassage|\bmeditat|\bpersonal train|\bworkout|\bcrossfit/i,
    summary: (n) => `${n} is a calm, welcoming wellness studio with classes and care for every level.`,
    audience: 'People who want to feel stronger and calmer, from first-timers to regulars',
    goal: 'Book a first class or visit',
    features: ['Classes for every level', 'Friendly, experienced teachers', 'Easy online booking'],
    pages: [
      HOME('A calm welcome and a button to book a first visit', [
        'Hero with book button',
        'Next classes',
        'Why people come',
      ]),
      P('Classes', 'What is on offer, with times and prices', 'menu', ['Timetable with prices']),
      ABOUT('The people and the approach'),
      CONTACT('Book a visit and find the studio', ['Booking form', 'Address and hours']),
    ],
    hero: {
      eyebrow: 'Slow down, feel better',
      h1: 'Space to <em>breathe and reset</em>',
      cta: 'Book a class',
      second: 'See the classes',
      layouts: ['split', 'center'],
    },
    palettes: [
      {
        mood: 'calm, fresh and trustworthy',
        colors: [
          ['Mist', '#f3f8f5'],
          ['Forest', '#2f7a5b'],
          ['Sage', '#9ccfb4'],
          ['Ink', '#16302a'],
        ],
      },
      {
        mood: 'soft, warm and grounded',
        colors: [
          ['Sand', '#faf4ec'],
          ['Terracotta', '#c2683f'],
          ['Sage', '#a7b89a'],
          ['Bark', '#2e2a24'],
        ],
      },
    ],
    fonts: ['rounded', 'sans'],
    style: 'Soft shapes, lots of breathing room and natural, calming colours',
    must: ['A timetable with times and prices', 'A first-visit offer', 'Easy booking'],
    avoid: ['Aggressive fitness imagery', 'Cluttered pages'],
    rows: [
      ['Morning flow', 'Gentle, strengthening, every day at 7:00', '$18'],
      ['Lunchtime reset', '30 minutes to breathe and stretch, 12:30', '$12'],
      ['Strength and mobility', 'Tue and Thu at 18:30, all levels', '$20'],
      ['Evening unwind', 'Slow and restorative, Fridays at 19:00', '$18'],
      ['Beginner’s course', 'Four weeks, small group', '$60'],
      ['Private session', 'One to one, your pace', '$55'],
    ],
    hours: 'Mon–Sat, 6:30–20:00',
    emoji: '🧘',
  },
  {
    id: 'salon',
    label: 'Salon or beauty',
    match: /\bsalon|\bbarber|\bhair\b|\bnails?\b|\bbeauty|\bmakeup|\bmake-up|\blashes|\btattoo|\bbrow/i,
    summary: (n) => `${n} is a friendly salon with skilled stylists and easy online booking.`,
    audience: 'People who want to look and feel their best and book without a phone call',
    goal: 'Book an appointment',
    features: ['Clear services and prices', 'Book a time that suits you', 'Friendly, skilled stylists'],
    pages: [
      HOME('A stylish welcome and a button to book', [
        'Hero with book button',
        'Popular services',
        'Before and after',
      ]),
      P('Services', 'Treatments with prices and duration', 'menu', ['Service list with prices']),
      P('Gallery', 'A grid of recent work', 'gallery', ['Photo grid']),
      CONTACT('Book an appointment and find the salon', ['Booking form', 'Address and hours']),
    ],
    hero: {
      eyebrow: 'Look good, feel better',
      h1: 'Your best look, <em>made easy</em>',
      cta: 'Book now',
      second: 'See services',
      layouts: ['split', 'poster'],
    },
    palettes: [
      {
        mood: 'chic, soft and confident',
        colors: [
          ['Blush', '#fff3f2'],
          ['Rosewood', '#b83a54'],
          ['Gold', '#d4a24c'],
          ['Plum', '#2b1822'],
        ],
      },
      {
        mood: 'sleek and modern',
        colors: [
          ['Pearl', '#f6f5f3'],
          ['Black', '#18181b'],
          ['Champagne', '#c9a66b'],
          ['Ink', '#111111'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'Elegant, airy layout with refined type and soft accent colours',
    must: ['Services with prices', 'A Book now button everywhere', 'A gallery of work'],
    avoid: ['Clutter', 'Software language'],
    rows: [
      ['Cut and style', 'Consultation, wash, cut and finish', '$55'],
      ['Colour and gloss', 'Full colour with a shine treatment', '$120'],
      ['Balayage', 'Soft, sun-kissed highlights', '$180'],
      ['Gel manicure', 'Shape, cuticle care and long-lasting colour', '$40'],
      ['Brow shape and tint', 'Define and darken', '$28'],
      ['Express blow-dry', 'Wash and style in 30 minutes', '$35'],
    ],
    works: [
      ['Soft balayage', 'Colour'],
      ['Textured crop', 'Cut'],
      ['Glossy waves', 'Style'],
      ['Chrome nails', 'Nails'],
      ['Bridal updo', 'Event'],
      ['Copper tones', 'Colour'],
    ],
    hours: 'Tue–Sat, 9:00–19:00',
    emoji: '💇',
  },
  {
    id: 'tech',
    label: 'Software or startup',
    match:
      /\bsaas|\bsoftware|\bstartup|\bAI\b|\bapp\b|\bplatform|\bdashboard|\btech\b|\bcrypto|\bdeveloper|\bapi\b|\bautomation/i,
    summary: (n) => `${n} is a simple, fast software tool that takes the busywork off your plate.`,
    audience: 'Busy teams and individuals who want a simple tool that just works',
    goal: 'Try it and get set up in minutes',
    features: ['Set up in minutes', 'Works the way you already work', 'Friendly human support'],
    pages: [
      HOME('A clear promise, one button and a look at the product', [
        'Hero with Get started',
        'Product preview',
        'Logos and proof',
      ]),
      P('Features', 'What it does, in a few simple cards', 'services', ['Feature cards']),
      P('Pricing', 'Plans in plain words', 'pricing', ['Three plans']),
      CONTACT('Talk to the team or ask for a demo', ['Demo request form', 'Email']),
    ],
    hero: {
      eyebrow: 'Built to save you time',
      h1: 'Do more with <em>less effort</em>',
      cta: 'Get started',
      second: 'See what it does',
      layouts: ['split', 'center'],
    },
    palettes: [
      {
        mood: 'clear, modern and dependable',
        colors: [
          ['Foam', '#f0f7ff'],
          ['Blue', '#2563eb'],
          ['Sky', '#38bdf8'],
          ['Navy', '#0f1c3a'],
        ],
      },
      {
        mood: 'sharp, dark and technical',
        colors: [
          ['Night', '#0d0f16'],
          ['Indigo', '#6366f1'],
          ['Cyan', '#22d3ee'],
          ['Snow', '#eef0f6'],
        ],
      },
    ],
    fonts: ['sans', 'mono'],
    style: 'Crisp, spacious layout, a product preview and one strong accent colour',
    must: ['One primary call to action', 'Plain-words benefits', 'Pricing that is easy to compare'],
    avoid: ['Jargon', 'Stock photos of people with laptops'],
    plans: [
      ['Starter', '$0', 'For trying it out', ['One project', 'Community help']],
      [
        'Pro',
        '$12',
        'For people who use it every day',
        ['Unlimited projects', 'Priority help', 'Custom colours'],
      ],
      ['Team', '$29', 'For small teams', ['Everything in Pro', 'Shared workspace', 'Admin controls']],
    ],
    emoji: '⚡',
  },
  {
    id: 'business',
    label: 'Business or professional services',
    match:
      /\bconsult|\blaw\b|\blawyer|\battorney|\baccount|\bagency|\bfirm\b|\bfinancial|\binsurance|\badvis|\bcoach|\bmarketing|\bcompany\b|\bcorporate|\blogistics/i,
    summary: (n) => `${n} is a trusted team that helps clients with clear advice and reliable results.`,
    audience: 'Owners and managers who want a trustworthy expert and a clear next step',
    goal: 'Book a free consultation',
    features: ['Clear services and fees', 'Experienced, friendly experts', 'A free first conversation'],
    pages: [
      HOME('A confident promise and a button to book a consultation', [
        'Hero with Book a call',
        'Proof and numbers',
        'Services overview',
      ]),
      P('Services', 'What we do for clients', 'services', ['Service cards']),
      P('Team', 'The people behind the work', 'team', ['Team cards']),
      CONTACT('Book a free consultation', ['Enquiry form', 'Office details']),
    ],
    hero: {
      eyebrow: 'Trusted advice, clear results',
      h1: 'Expert help, <em>without the jargon</em>',
      cta: 'Book a free call',
      second: 'Our services',
      layouts: ['split', 'left-visual'],
    },
    palettes: [
      {
        mood: 'trustworthy, calm and professional',
        colors: [
          ['Paper', '#f7f8fb'],
          ['Navy', '#1e3a8a'],
          ['Gold', '#c8a24a'],
          ['Ink', '#111827'],
        ],
      },
      {
        mood: 'steady and authoritative',
        colors: [
          ['Stone', '#f6f6f4'],
          ['Forest', '#14532d'],
          ['Brass', '#b08d57'],
          ['Charcoal', '#1c1c1c'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'Structured, confident layout with plenty of proof, calm colour and a clear next step',
    must: [
      'Credentials and proof',
      'A consultation button in the header',
      'Services in plain words',
      'Team with names',
    ],
    avoid: ['Playful language', 'Jargon', 'Unclear prices'],
    team: [
      ['Alex Morgan', 'Founder and lead advisor'],
      ['Priya Shah', 'Senior consultant'],
      ['Tom Becker', 'Client manager'],
    ],
    emoji: '💼',
  },
  {
    id: 'education',
    label: 'Course, school or tutoring',
    match:
      /\bcourses?\b|\bschool|\btutor|\bclasses\b|\blearning (?:centre|center)|\btuition|\bacademy|\bcollege|\bteacher|\blesson|\bworkshop|\bbootcamp|\bstudents?\b/i,
    summary: (n) =>
      `${n} offers friendly, practical lessons that help students learn faster and with confidence.`,
    audience: 'Students and parents looking for clear, trustworthy teaching',
    goal: 'Enrol or book a trial lesson',
    features: ['Clear course outlines', 'Small groups and friendly teachers', 'Free trial lesson'],
    pages: [
      HOME('A reassuring welcome and a button to enrol', [
        'Hero with Enrol button',
        'Results and numbers',
        'Courses overview',
      ]),
      P('Courses', 'What you can study, with levels and prices', 'menu', ['Course list with prices']),
      ABOUT('The teachers and the way we teach'),
      CONTACT('Enrol or book a free trial', ['Enrolment form', 'Address and hours']),
    ],
    hero: {
      eyebrow: 'Learn with people who care',
      h1: 'Learn faster, <em>with confidence</em>',
      cta: 'Enrol now',
      second: 'See courses',
      layouts: ['split', 'left-visual'],
    },
    palettes: [
      {
        mood: 'friendly, bright and encouraging',
        colors: [
          ['Chalk', '#f8f9ff'],
          ['Indigo', '#4f46e5'],
          ['Sun', '#fbbf24'],
          ['Ink', '#1e1b3a'],
        ],
      },
      {
        mood: 'warm and academic',
        colors: [
          ['Parchment', '#fbf7ee'],
          ['Burgundy', '#8c2f39'],
          ['Gold', '#d4a73a'],
          ['Ink', '#2a1d1d'],
        ],
      },
    ],
    fonts: ['rounded', 'serif'],
    style: 'Encouraging, clear and bright, with simple course cards and friendly type',
    must: ['Courses with level, length and price', 'A free trial or enrol button', 'Teacher bios'],
    avoid: ['Cold corporate tone', 'Dense text'],
    rows: [
      ['Beginner course', '8 weeks, small group, no experience needed', '$180'],
      ['Intermediate course', '8 weeks, build real confidence', '$220'],
      ['Weekend intensive', 'Two days, hands-on, all materials included', '$140'],
      ['One-to-one lessons', 'Flexible times, tailored to you', '$45/hr'],
    ],
    emoji: '📚',
  },
  {
    id: 'realestate',
    label: 'Real estate or rentals',
    match:
      /\breal estate|\bproperty|\bproperties|\bapartments?\b|\bhouses?\b|\brentals?\b|\bvilla|\bhomes? for\b|\brealtor|\bestate agent|\bvacation/i,
    summary: (n) => `${n} helps people find the right home or stay, with honest advice and clear listings.`,
    audience: 'Buyers, renters and guests who want clear details and quick answers',
    goal: 'Book a viewing or enquire about a place',
    features: ['Clear listings with photos and prices', 'Book a viewing online', 'Local, honest advice'],
    pages: [
      HOME('A confident welcome with featured places', [
        'Hero with Browse button',
        'Featured listings',
        'Why choose us',
      ]),
      P('Listings', 'Places available, with price and details', 'listings', ['Listing cards with price']),
      ABOUT('The team and their local knowledge'),
      CONTACT('Book a viewing or ask a question', ['Enquiry form', 'Office details']),
    ],
    hero: {
      eyebrow: 'Find a place that feels like home',
      h1: 'Your next place, <em>found</em>',
      cta: 'Browse listings',
      second: 'Book a viewing',
      layouts: ['poster', 'split'],
    },
    palettes: [
      {
        mood: 'refined, calm and premium',
        colors: [
          ['Ivory', '#faf7f2'],
          ['Bronze', '#8b6b3f'],
          ['Sand', '#d9c5a0'],
          ['Espresso', '#1f1a14'],
        ],
      },
      {
        mood: 'modern and trustworthy',
        colors: [
          ['Cloud', '#f5f7fa'],
          ['Teal', '#0e7490'],
          ['Coral', '#f97362'],
          ['Navy', '#0f172a'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'Photo-led, spacious cards with price, size and location up front',
    must: [
      'Listing cards with price, beds, baths and area',
      'A viewing or enquiry button',
      'Location information',
    ],
    avoid: ['Missing prices', 'Tiny photos'],
    rows: [
      ['Sunny two-bed apartment', 'City centre · 2 beds · 1 bath · 78 m²', '$1,850/mo'],
      ['Family house with garden', 'Greenfield · 4 beds · 2 baths · 160 m²', '$520,000'],
      ['Studio near the park', 'Riverside · 1 bed · 1 bath · 35 m²', '$1,150/mo'],
      ['Seaview villa', 'Harbour bay · 5 beds · 4 baths · 280 m²', '$890/night'],
    ],
    emoji: '🏡',
  },
  {
    id: 'medical',
    label: 'Clinic or healthcare',
    match: /\bclinic|\bdent|\bdoctor|\bmedical|\bhealth ?care|\btherap|\bphysio|\bvet\b|\bpharmac|\boptic/i,
    summary: (n) => `${n} is a caring clinic with experienced professionals and easy appointments.`,
    audience: 'Patients and families who want clear information and a gentle, trustworthy team',
    goal: 'Book an appointment',
    features: ['Clear treatments and fees', 'Experienced, caring team', 'Easy online appointments'],
    pages: [
      HOME('A calm, reassuring welcome and a button to book', [
        'Hero with Book button',
        'Treatments overview',
        'Why patients choose us',
      ]),
      P('Treatments', 'What we treat, in plain words', 'services', ['Treatment cards']),
      P('Team', 'The professionals who will look after you', 'team', ['Team cards with roles']),
      CONTACT('Book an appointment and find the clinic', ['Appointment form', 'Address, phone and hours']),
    ],
    hero: {
      eyebrow: 'Care you can trust',
      h1: 'Gentle care, <em>every visit</em>',
      cta: 'Book an appointment',
      second: 'Our treatments',
      layouts: ['split', 'left-visual'],
    },
    palettes: [
      {
        mood: 'calm, clean and reassuring',
        colors: [
          ['Mist', '#f2f9fb'],
          ['Teal', '#0e7490'],
          ['Mint', '#7dd3c0'],
          ['Ink', '#0b2b36'],
        ],
      },
      {
        mood: 'soft, caring and bright',
        colors: [
          ['Cloud', '#f6f9ff'],
          ['Blue', '#2563eb'],
          ['Peach', '#fdba9b'],
          ['Navy', '#10264d'],
        ],
      },
    ],
    fonts: ['sans', 'rounded'],
    style: 'Clean, calm layout with plenty of white space, gentle colour and big readable type',
    must: [
      'Opening hours and emergency information',
      'Team with qualifications',
      'A clear Book button',
      'Plain-words treatment descriptions',
    ],
    avoid: ['Alarming imagery', 'Medical jargon', 'Promises of cures'],
    team: [
      ['Dr. Sara Lin', 'Lead practitioner'],
      ['Dr. James Okoye', 'Specialist'],
      ['Nora Evans', 'Practice manager'],
    ],
    hours: 'Mon–Fri, 8:00–18:00 · Sat, 9:00–13:00',
    emoji: '🩺',
  },
  {
    id: 'event',
    label: 'Event or wedding',
    match:
      /\bwedding|\bevents?\b|\bconference|(?<!-)\bpart(?:y|ies)\b|\bfestival|\bbirthday|\bmeetup|\bsummit|\bconcert|\bgala/i,
    summary: (n) =>
      `${n} is the home for everything guests need to know, from the date and place to the schedule.`,
    audience: 'Guests who want the details, the schedule and a simple way to reply',
    goal: 'Reply to the invitation or get a ticket',
    features: ['Date, place and schedule', 'Simple RSVP', 'Travel and stay information'],
    pages: [
      HOME('The date, the place and a button to reply', [
        'Big date and place',
        'Countdown note',
        'RSVP button',
      ]),
      P('Schedule', 'What happens, hour by hour', 'events', ['Timeline']),
      P('Gallery', 'Photos and moments', 'gallery', ['Photo grid']),
      CONTACT('RSVP and ask questions', ['RSVP form', 'Venue and travel details']),
    ],
    hero: {
      eyebrow: 'Save the date',
      h1: 'Join us for <em>a day to remember</em>',
      cta: 'RSVP',
      second: 'See the schedule',
      layouts: ['center', 'poster'],
    },
    palettes: [
      {
        mood: 'romantic, soft and elegant',
        colors: [
          ['Ivory', '#fbf6f1'],
          ['Rose', '#b95c70'],
          ['Gold', '#c9a063'],
          ['Plum', '#2d1b24'],
        ],
      },
      {
        mood: 'festive, bold and energetic',
        colors: [
          ['Night', '#120f24'],
          ['Magenta', '#e11d74'],
          ['Gold', '#fbbf24'],
          ['Snow', '#f6f3ff'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'A big date and place, an elegant timeline and one obvious reply button',
    must: ['Date, time and place at the very top', 'A schedule', 'An RSVP form', 'Travel and stay tips'],
    avoid: ['Business language', 'Too many pages'],
    rows: [
      ['Doors open', 'Welcome drinks and music', '4:00 pm'],
      ['Ceremony', 'The main moment, seated', '5:00 pm'],
      ['Dinner', 'Long tables and good food', '6:30 pm'],
      ['Dancing', 'Live music until late', '9:00 pm'],
    ],
    works: [
      ['The venue', 'Place'],
      ['Garden', 'Place'],
      ['The table', 'Detail'],
      ['The band', 'Music'],
      ['Flowers', 'Detail'],
      ['Evening light', 'Place'],
    ],
    emoji: '🎉',
  },
  {
    id: 'nonprofit',
    label: 'Charity or community',
    match:
      /\bcharity|\bnon-?profit|\bngo\b|\bdonat|\bvolunteer|\bcommunity|\bfoundation|\bcause|\bchurch|\bmosque|\btemple/i,
    summary: (n) =>
      `${n} brings people together to make a real difference, and shows exactly how help is used.`,
    audience: 'Supporters, volunteers and neighbours who want to help',
    goal: 'Donate or volunteer',
    features: ['Clear impact and stories', 'Simple, safe donations', 'Volunteer sign-up'],
    pages: [
      HOME('A heartfelt promise and a button to donate', [
        'Hero with Donate button',
        'Impact numbers',
        'A story',
      ]),
      P('Impact', 'What the help achieves', 'services', ['Impact cards']),
      P('Stories', 'News and stories from the community', 'posts', ['Story list']),
      CONTACT('Volunteer, donate or get in touch', ['Volunteer form', 'Contact details']),
    ],
    hero: {
      eyebrow: 'Together we can do more',
      h1: 'Small acts, <em>big change</em>',
      cta: 'Donate',
      second: 'Our impact',
      layouts: ['split', 'poster'],
    },
    palettes: [
      {
        mood: 'warm, hopeful and human',
        colors: [
          ['Cream', '#fff8ef'],
          ['Terracotta', '#c2410c'],
          ['Sun', '#f5b83d'],
          ['Brown', '#35241a'],
        ],
      },
      {
        mood: 'caring, calm and green',
        colors: [
          ['Mist', '#f3f8f3'],
          ['Green', '#2f7d4f'],
          ['Sky', '#7cc0e3'],
          ['Ink', '#13291c'],
        ],
      },
    ],
    fonts: ['rounded', 'serif'],
    style: 'Warm, human and hopeful, with honest numbers and one clear way to give',
    must: [
      'A visible Donate button',
      'Numbers showing impact',
      'Real stories',
      'Transparency about how money is used',
    ],
    avoid: ['Guilt-trip language', 'Cluttered pages'],
    posts: [
      [
        'Three hundred meals shared this month',
        'Thanks to our volunteers and neighbours, nobody went without.',
        'Nov 20',
        '3 min',
      ],
      ['Meet Rana, our newest volunteer', 'Why she joined and what she has learned.', 'Nov 6', '4 min'],
      ['How your donations are used', 'A simple breakdown, line by line.', 'Oct 18', '3 min'],
    ],
    emoji: '🤝',
  },
  {
    id: 'travel',
    label: 'Hotel, travel or tours',
    match:
      /\bhotel|\btravel|\btours?\b|\bhostel|\bresort|\bguesthouse|\bbnb|\bbed and breakfast|\btrip|\bcamping|\bsafari/i,
    summary: (n) => `${n} offers memorable stays and trips, with honest details and easy booking.`,
    audience: 'Travellers who want a great experience and no surprises',
    goal: 'Book a stay or a trip',
    features: ['Clear rooms or trips with prices', 'Easy booking', 'Local tips from people who live here'],
    pages: [
      HOME('A beautiful welcome and a button to book', [
        'Hero with Book button',
        'Highlights',
        'Guest reviews',
      ]),
      P('Stays', 'Rooms or trips, with prices', 'listings', ['Cards with price per night']),
      P('Gallery', 'Photos of the place', 'gallery', ['Photo grid']),
      CONTACT('Book or ask a question', ['Booking form', 'Location and directions']),
    ],
    hero: {
      eyebrow: 'Stay a little longer',
      h1: 'Where your next <em>story begins</em>',
      cta: 'Book your stay',
      second: 'See the rooms',
      layouts: ['poster', 'split'],
    },
    palettes: [
      {
        mood: 'sunny, open and adventurous',
        colors: [
          ['Sand', '#fff7ea'],
          ['Ocean', '#0e7490'],
          ['Sun', '#f59e0b'],
          ['Ink', '#12303a'],
        ],
      },
      {
        mood: 'rich, quiet and luxurious',
        colors: [
          ['Ivory', '#faf7f2'],
          ['Forest', '#1f5d4b'],
          ['Brass', '#b08d57'],
          ['Charcoal', '#1d1d1b'],
        ],
      },
    ],
    fonts: ['serif', 'sans'],
    style: 'Photo-led and airy, with price per night and a booking button always in reach',
    must: ['Price per night', 'Photos', 'A booking button', 'Location and how to get there'],
    avoid: ['Hidden fees', 'Cluttered pages'],
    rows: [
      ['Garden room', 'Queen bed, private terrace, breakfast included', '$120/night'],
      ['Sea-view suite', 'King bed, balcony, bath', '$210/night'],
      ['Family cabin', 'Two bedrooms, kitchen, garden', '$260/night'],
      ['Sunrise hike', 'Guided, half day, lunch included', '$45'],
    ],
    works: [
      ['The garden', 'Place'],
      ['Sea view', 'Room'],
      ['Breakfast', 'Food'],
      ['The cabin', 'Room'],
      ['Evening terrace', 'Place'],
      ['Trail', 'Trip'],
    ],
    emoji: '🌴',
  },
  {
    id: 'trades',
    label: 'Home services or trades',
    match:
      /\bplumb|\belectric|\bcleaning|\bcleaner|\broof|\bpaint(?:er|ing)|\bremodel|\bconstruction|\bcontractor|\blandscap|\bhandyman|\bmover|\bgarage|\bmechanic/i,
    summary: (n) =>
      `${n} is a reliable local team that shows up on time, does the job right and keeps prices fair.`,
    audience: 'Homeowners who want a trustworthy local pro and a fast quote',
    goal: 'Get a free quote',
    features: ['Free, no-obligation quotes', 'Fast, reliable service', 'Fully insured and guaranteed'],
    pages: [
      HOME('A reassuring promise and a button for a free quote', [
        'Hero with Get a quote',
        'Trust badges',
        'Services overview',
      ]),
      P('Services', 'What we do, in plain words', 'services', ['Service cards']),
      P('Projects', 'Recent jobs, before and after', 'gallery', ['Project grid']),
      CONTACT('Get a free quote', ['Quote form', 'Phone and service area']),
    ],
    hero: {
      eyebrow: 'Local, reliable, insured',
      h1: 'Done right, <em>on time</em>',
      cta: 'Get a free quote',
      second: 'Our services',
      layouts: ['split', 'left-visual'],
    },
    palettes: [
      {
        mood: 'strong, dependable and friendly',
        colors: [
          ['Paper', '#f7f7f5'],
          ['Orange', '#ea580c'],
          ['Navy', '#1e3a5f'],
          ['Ink', '#171717'],
        ],
      },
      {
        mood: 'solid and trustworthy',
        colors: [
          ['Cloud', '#f4f6f8'],
          ['Green', '#15803d'],
          ['Yellow', '#facc15'],
          ['Charcoal', '#1c1f23'],
        ],
      },
    ],
    fonts: ['sans'],
    style: 'Strong, simple and trustworthy, with the phone number and quote button always visible',
    must: [
      'A visible phone number',
      'A free quote button in the header',
      'Service area',
      'Guarantees and reviews',
    ],
    avoid: ['Fancy language', 'Vague services'],
    works: [
      ['Kitchen refit', 'Remodel'],
      ['Roof repair', 'Roofing'],
      ['Garden patio', 'Landscaping'],
      ['Bathroom update', 'Remodel'],
      ['Fresh paint', 'Painting'],
      ['New boiler', 'Heating'],
    ],
    emoji: '🛠️',
  },
  {
    id: 'personal',
    label: 'Personal site or CV',
    match:
      /\bpersonal (?:site|website|page)|\bmy resume|\bmy cv\b|\bresume\b|\bcv\b|\bbio page|\blink in bio|\babout me\b/i,
    summary: (n) => `${n} is a simple personal site that says who I am, what I do and how to reach me.`,
    audience: 'Employers, clients and collaborators who want to know me quickly',
    goal: 'Get in touch or read the CV',
    features: ['A clear intro', 'Work and experience', 'Easy contact'],
    pages: [
      HOME('A friendly intro with a photo and one button', [
        'Name and role',
        'Short intro',
        'Contact button',
      ]),
      P('Experience', 'Work, projects and skills', 'events', ['Timeline']),
      CONTACT('The best ways to reach me', ['Short form', 'Email and links']),
    ],
    hero: {
      eyebrow: 'Hello, I am',
      h1: 'I make things <em>people use</em>',
      cta: 'Say hello',
      second: 'See experience',
      layouts: ['left-visual', 'center'],
    },
    palettes: [
      {
        mood: 'friendly, simple and personal',
        colors: [
          ['Paper', '#faf8f4'],
          ['Indigo', '#4f46e5'],
          ['Peach', '#fb923c'],
          ['Ink', '#1f2937'],
        ],
      },
      {
        mood: 'clean and minimal',
        colors: [
          ['White', '#ffffff'],
          ['Black', '#111827'],
          ['Mint', '#34d399'],
          ['Ink', '#111827'],
        ],
      },
    ],
    fonts: ['sans', 'serif'],
    style: 'Minimal and personal, with a big friendly name and lots of space',
    must: ['Name and role in the first line', 'A short bio', 'Links and email'],
    avoid: ['Long lists', 'Heavy design'],
    rows: [
      ['Senior designer, Studio North', 'Led product design for three launches', '2022 – now'],
      ['Designer, Brightwork', 'Brand and web for 20+ clients', '2019 – 2022'],
      ['BA Design, City University', 'Graduated with distinction', '2019'],
    ],
    emoji: '👋',
  },
  {
    id: 'general',
    label: 'Small business or general',
    match: /$^/,
    summary: (n) =>
      `A modern website for ${n.toLowerCase()} that explains what you offer and makes it easy to get in touch.`,
    audience: 'People who are new to it and want a quick, clear answer on their phone or laptop',
    goal: 'Get in touch or place an order',
    features: [
      'See what you offer at a glance',
      'Send a message or place a request',
      'Read honest reviews from others',
    ],
    pages: [
      HOME('A welcoming headline, a short promise and one clear button', [
        'Hero with one button',
        'Short intro',
      ]),
      P('What we offer', 'The main things people can get, as simple cards', 'services', ['Offer cards']),
      ABOUT('Who is behind it and why they do it'),
      CONTACT('A short form and the details to reach you'),
    ],
    hero: {
      eyebrow: 'Made with care',
      h1: '{name}, <em>made simple</em>',
      cta: 'Get in touch',
      second: 'Learn more',
      layouts: ['split', 'center', 'left-visual'],
    },
    palettes: [
      {
        mood: 'clean, modern and friendly',
        colors: [
          ['Cloud', '#f6f7fb'],
          ['Indigo', '#4f46e5'],
          ['Sky', '#38bdf8'],
          ['Ink', '#161a2b'],
        ],
      },
      {
        mood: 'fresh and optimistic',
        colors: [
          ['Mist', '#f4faf7'],
          ['Green', '#16a34a'],
          ['Lime', '#a3e635'],
          ['Ink', '#122017'],
        ],
      },
      {
        mood: 'warm and welcoming',
        colors: [
          ['Peach', '#fff4ee'],
          ['Orange', '#f97316'],
          ['Pink', '#ec4899'],
          ['Plum', '#3a1d12'],
        ],
      },
    ],
    fonts: ['sans', 'rounded'],
    style: 'Clean and friendly with generous spacing and one strong accent colour',
    must: ['A clear first headline', 'One main button', 'Contact details'],
    avoid: ['Filler sections', 'Jargon'],
    emoji: '✨',
  },
];

const ORDER = [
  'bakery',
  'restaurant',
  'blog',
  'wellness',
  'salon',
  'medical',
  'realestate',
  'travel',
  'trades',
  'event',
  'nonprofit',
  'education',
  'portfolio',
  'personal',
  'tech',
  'shop',
  'business',
  'general',
];
PLAYBOOKS.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));

export const playbookById = (id?: string | null): Playbook =>
  PLAYBOOKS.find((p) => p.id === id) ?? PLAYBOOKS.find((p) => p.id === 'general')!;

/** The kind of site a request points to, from its own words (the planner also chooses and may override). */
export function playbookFor(text: string): Playbook {
  // The format of the site decides first ("a food blog" is a blog, "an online store for cakes" is a shop),
  // unless it only comes up as an extra ("a bakery website with a blog").
  const main = text.split(/\b(?:with|including|plus|and also|that has|having)\b/i)[0] ?? text;
  const format = FORMATS.find(([, re]) => re.test(main))?.[0];
  if (format) return playbookById(format);
  return PLAYBOOKS.find((p) => p.id !== 'general' && p.match.test(text)) ?? playbookById('general');
}

const FORMATS: [string, RegExp][] = [
  ['personal', /\bresume\b|\bcv\b|\bpersonal (?:site|website|page)/i],
  ['portfolio', /\bportfolio/i],
  ['blog', /\bblog|\bmagazine|\bpodcast|\bnewsletter/i],
  ['shop', /\bonline\s+(?:shop|store|boutique)|\be-?commerce/i],
];

/** One line per kind for the planner to choose from. */
export const playbookCatalogue = () =>
  PLAYBOOKS.map(
    (p) => `- ${p.id}: ${p.label}. Pages people expect: ${p.pages.map((g) => g.name).join(', ')}.`,
  ).join('\n');

/** Everything Jack knows about one kind of site, as text for the planner or the builder. */
export function playbookText(id?: string | null): string {
  const p = playbookById(id);
  return [
    `Kind of site: ${p.label} (${p.id})`,
    `Pages people expect, and what goes in each:\n${p.pages.map((g) => `- ${g.name}: ${g.what}. Blocks: ${g.sections.join('; ')}`).join('\n')}`,
    `Suited look: ${p.palettes[0]!.mood}. ${p.style}. Fonts: ${p.fonts.join(' or ')}.`,
    `This kind of site must have: ${p.must.join('; ')}.`,
    `Avoid: ${p.avoid.join('; ')}.`,
  ].join('\n');
}
