export interface Skill {
  value: string;
  label: string;
  category: string;
}

export const ALL_SKILLS: Skill[] = [
  // 1. Core Architecture & Strategic Design
  { value: "Venture Ideation & Pivoting", label: "Venture Ideation & Pivoting", category: "Core Strategy" },
  { value: "Business Model Canvas Design", label: "Business Model Canvas Design", category: "Core Strategy" },
  { value: "TAM/SAM Market Estimation", label: "TAM/SAM Market Estimation", category: "Core Strategy" },
  { value: "Competitive Intelligence Mapping", label: "Competitive Intelligence Mapping", category: "Core Strategy" },
  { value: "SaaS Financial & LTV Projection", label: "SaaS Financial & LTV Projection", category: "Core Strategy" },
  { value: "Equity & Cap Table Design", label: "Equity & Cap Table Design", category: "Core Strategy" },
  { value: "Blue Ocean Strategic Analysis", label: "Blue Ocean Strategic Analysis", category: "Core Strategy" },
  { value: "Regulatory Compliance Audit", label: "Regulatory Compliance Audit", category: "Core Strategy" },
  
  // 2. Engineering & System Design
  { value: "Advanced System Architecture", label: "Advanced System Architecture", category: "Technical & Systems" },
  { value: "Express/NodeJS Microservices", label: "Express/NodeJS Microservices", category: "Technical & Systems" },
  { value: "React 19 & Next.js Architecture", label: "React 19 & Next.js Architecture", category: "Technical & Systems" },
  { value: "TypeScript Layout Engineering", label: "TypeScript Layout Engineering", category: "Technical & Systems" },
  { value: "Google Cloud Platform & Devops", label: "Google Cloud Platform & Devops", category: "Technical & Systems" },
  { value: "CI/CD Deployment Pipelines", label: "CI/CD Deployment Pipelines", category: "Technical & Systems" },
  { value: "Firestore Schema Engineering", label: "Firestore Schema Engineering", category: "Technical & Systems" },
  { value: "Automated Vitest Coverage", label: "Automated Vitest Coverage", category: "Technical & Systems" },
  { value: "REST API Design & GraphQL", label: "REST API Design & GraphQL", category: "Technical & Systems" },
  
  // 3. AI Integrations & Automation Tools
  { value: "Gemini SDK Orchestration", label: "Gemini SDK Orchestration", category: "AI & Automation" },
  { value: "Google Search Grounding Engine", label: "Google Search Grounding Engine", category: "AI & Automation" },
  { value: "Vector DB & Chunky Optimization", label: "Vector DB & Chunky Optimization", category: "AI & Automation" },
  { value: "Autonomous Action Pipeline Loops", label: "Autonomous Action Pipeline Loops", category: "AI & Automation" },
  { value: "Interactive Agent Swarms Tuning", label: "Interactive Agent Swarms Tuning", category: "AI & Automation" },
  { value: "Web Scraping & DOM Extractors", label: "Web Scraping & DOM Extractors", category: "AI & Automation" },
  { value: "Plaid Financial Banking Integration", label: "Plaid Financial Banking Integration", category: "AI & Automation" },
  { value: "Stripe Payment Gateway Gateways", label: "Stripe Payment Gateway Gateways", category: "AI & Automation" },

  // 4. Marketing, Brand Strategy & Content Creation
  { value: "Conversion Copywriting & Ad copy", label: "Conversion Copywriting & Ad copy", category: "Marketing & Branding" },
  { value: "Automated Brand Palette Curation", label: "Automated Brand Palette Curation", category: "Marketing & Branding" },
  { value: "SEO Keyword Matrix & Crawler Optimization", label: "SEO Keyword Matrix Optimization", category: "Marketing & Branding" },
  { value: "Viral Loop Marketing Engineering", label: "Viral Loop Marketing Engineering", category: "Marketing & Branding" },
  { value: "Cold Email Outreach Automation", label: "Cold Email Outreach Automation", category: "Marketing & Branding" },
  { value: "Stripe Checkout Funnel Tuning", label: "Stripe Checkout Funnel Tuning", category: "Marketing & Branding" },
  { value: "Social Media Distribution Bots", label: "Social Media Distribution Bots", category: "Marketing & Branding" },
  { value: "User Acquisition Analytics", label: "User Acquisition Analytics", category: "Marketing & Branding" }
];
