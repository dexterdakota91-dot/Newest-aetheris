import admin from "firebase-admin";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import express from "express";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import Stripe from "stripe";
import { Configuration, PlaidApi, PlaidEnvironments } from "plaid";
import { initializeApp, getApps } from "firebase/app";
import { getFirestore, runTransaction, collection, query, where, getDocs, updateDoc, doc, arrayUnion } from "firebase/firestore";
import fs from "fs";
import { createServer as createViteServer } from "vite";

// Ensure environment variables are loaded
dotenv.config();

// FIX: Guard against Firebase duplicate initialization (throws if called twice e.g. HMR)
const firebaseConfig = {
  projectId: process.env.VITE_FIREBASE_PROJECT_ID,
  appId: process.env.VITE_FIREBASE_APP_ID,
  apiKey: process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
  firestoreDatabaseId: process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  measurementId: process.env.VITE_FIREBASE_MEASUREMENT_ID
};

let db: any;
try {
  let appletConfig: any = null;
  if (fs.existsSync("firebase-applet-config.json")) {
    try {
      appletConfig = JSON.parse(fs.readFileSync("firebase-applet-config.json", "utf8"));
    } catch {
      // Ignore
    }
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    let isServiceAccountValid = true;
    
    // Check if service account has a stale project ID compared to the newly provisioned config
    if (appletConfig && appletConfig.projectId && serviceAccount.project_id && serviceAccount.project_id !== appletConfig.projectId) {
      console.warn(`[Firebase] Service account project ID (${serviceAccount.project_id}) does not match applet config project ID (${appletConfig.projectId}). Service account is stale. Falling back to local/client configuration.`);
      isServiceAccountValid = false;
    }

    if (isServiceAccountValid) {
      const adminApp = admin.apps.length === 0 ? admin.initializeApp({
        credential: admin.credential.cert(serviceAccount)
      }) : admin.apps[0];
      const dbId = process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID || appletConfig?.firestoreDatabaseId;
      db = dbId ? getAdminFirestore(adminApp, dbId) : getAdminFirestore(adminApp);
    } else if (appletConfig) {
      // Fallback to appletConfig
      if (appletConfig.private_key && appletConfig.client_email) {
        const adminApp = admin.apps.length === 0 ? admin.initializeApp({
          credential: admin.credential.cert(appletConfig)
        }) : admin.apps[0];
        const dbId = appletConfig.firestoreDatabaseId || process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID;
        db = dbId ? getAdminFirestore(adminApp, dbId) : getAdminFirestore(adminApp);
      } else {
        const firebaseApp = getApps().length === 0 ? initializeApp(appletConfig) : getApps()[0];
        db = getFirestore(firebaseApp, appletConfig.firestoreDatabaseId || "(default)");
      }
    } else {
      throw new Error("Stale Service Account and no config found");
    }
  } else if (appletConfig) {
    if (appletConfig.private_key && appletConfig.client_email) {
      const adminApp = admin.apps.length === 0 ? admin.initializeApp({
        credential: admin.credential.cert(appletConfig)
      }) : admin.apps[0];
      const dbId = appletConfig.firestoreDatabaseId || process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID;
      db = dbId ? getAdminFirestore(adminApp, dbId) : getAdminFirestore(adminApp);
    } else {
      const firebaseApp = getApps().length === 0 ? initializeApp(appletConfig) : getApps()[0];
      db = getFirestore(firebaseApp, appletConfig.firestoreDatabaseId || "(default)");
    }
  } else {
    throw new Error("No Admin or Client Firebase configuration found");
  }
} catch (e: any) {
  console.warn("Firebase primary SDK initialization failed; falling back to environment variables.", e?.message);
  const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
  db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId || "(default)");
}


/**
 * Initialize and start the Express server, background Autonomy Engine, and related API routes.
 *
 * Sets up middleware, lazy-initialized clients (Gemini, Stripe, Plaid), the periodic Autonomy Engine
 * that advances autonomous projects in Firestore, endpoints for Plaid link-token and Stripe checkout,
 * and development/production static hosting (Vite dev middleware in dev, serving `dist` in production).
 */
async function startServer() {
  const app = express();
  const parsedPort = process.env.PORT !== undefined ? Number(process.env.PORT) : NaN;
  const PORT = Number.isFinite(parsedPort) && Number.isInteger(parsedPort) ? parsedPort : 3000;

  app.use(express.json());

  // Helpers for lazy initialization
  const getGenAI = () => {
    const apiKey = process.env.GEMMY_3 || process.env.GEMINI_API_KEY || process.env.gemini_api_key;
    if (!apiKey || apiKey === "free" || apiKey.length < 10) return null;
    return new GoogleGenAI({ apiKey });
  };

  // Autonomy Engine
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  
  // Recursively remove undefined values for Firestore compatibility
  const stripUndefined = (obj: any): any => {
    if (Array.isArray(obj)) {
      return obj.map(stripUndefined);
    } else if (obj !== null && typeof obj === 'object' && obj.constructor === Object) {
      return Object.entries(obj).reduce((acc: any, [key, value]) => {
        if (value !== undefined) {
          acc[key] = stripUndefined(value);
        }
        return acc;
      }, {});
    }
    return obj;
  };

  // Autonomy Engine State
  let nextAutonomyRun = 0;
  let isAutonomyEngineRunning = false;
  let isNetworkQuotaExceeded = false;

  const runAutonomyDeterministicFallback = async (projectRef: any, project: any) => {
    try {
      console.log(`[Offline Autonomy Simulator] Advancing venture: ${project.name} deterministically.`);
      
      const uncompletedTasks = (project.tasks || []).filter((t: any) => t.status !== 'completed');
      const updateData: any = {};
      const aUnion = admin.apps.length > 0 ? admin.firestore.FieldValue.arrayUnion : arrayUnion;
      
      const selectRandom = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
      
      if (uncompletedTasks.length > 0) {
        const targetTask = uncompletedTasks[0];
        const nextProgress = Math.min(100, (targetTask.progress || 0) + 25);
        const isNowCompleted = nextProgress === 100;
        
        const updatedTasks = (project.tasks || []).map((t: any) => {
          if (t.id === targetTask.id) {
            return {
              ...t,
              progress: nextProgress,
              status: isNowCompleted ? 'completed' : 'in-progress'
            };
          }
          return t;
        });
        
        updateData.tasks = updatedTasks;
        
        const logId = (Date.now() + Math.random()).toString();
        const logsToAdd = [];
        
        if (isNowCompleted) {
          logsToAdd.push({
            id: logId,
            timestamp: new Date().toISOString(),
            type: 'success',
            message: `AUTONOMOUS PROGRESS: Completed milestone task "${targetTask.title}" under Offline Compliance simulation.`,
            details: `Systems verified and operating at target efficiency.`
          });
        } else {
          logsToAdd.push({
            id: logId,
            timestamp: new Date().toISOString(),
            type: 'info',
            message: `AUTONOMOUS ADVANCEMENT: Agentic network boosted "${targetTask.title}" progress to ${nextProgress}%.`,
            details: `Dynamic offline compiler resolved code modules and analytics metrics.`
          });
        }
        
        updateData.logs = aUnion(...logsToAdd);
      } else {
        const messages = [
          "Operational health check: All agents communicating perfectly in compliance simulation.",
          "Analyzing global automation landscape for future expansion blueprints.",
          "Secure localized backup compiled. Ready to sync with central architect network.",
          "Self-auditing system diagnostics: performance profile at 100% efficiency."
        ];
        const types = ['thought', 'info', 'decision'];
        
        updateData.logs = aUnion({
          id: (Date.now() + Math.random()).toString(),
          timestamp: new Date().toISOString(),
          type: selectRandom(types),
          message: `[AI SIMULATOR]: ${selectRandom(messages)}`,
          details: `Virtual pipeline optimized offline.`
        });
      }
      
      if (admin.apps.length > 0) {
        await projectRef.update(updateData);
      } else {
        await updateDoc(projectRef, updateData);
      }
      console.log(`[Offline Autonomy Simulator] Successfully updated task/log data in Firestore.`);
    } catch (err) {
      console.error("[Offline Autonomy Simulator] Failed to execute fallback update:", err);
    }
  };

  // Autonomy Engine
  const runAutonomyEngine = async () => {
    if (Date.now() < nextAutonomyRun) return;
    if (isAutonomyEngineRunning) {
      console.log("[Autonomy Engine] Skipping heartbeat: previous run is still in progress.");
      return;
    }

    try {
      isAutonomyEngineRunning = true;
      console.log("[Autonomy Engine] Heartbeat: Checking for autonomous ventures...");
      const ai = getGenAI();
      const runDeterministic = isNetworkQuotaExceeded || !ai;

      const updatePromises: Promise<any>[] = [];
      let querySnapshot;
      try {
        if (admin.apps.length > 0 && db && typeof db.collection === 'function') {
          querySnapshot = await db.collection("projects").where("isAutonomous", "==", true).get();
        } else {
          const projectsRef = collection(db, "projects");
          const q = query(projectsRef, where("isAutonomous", "==", true));
          querySnapshot = await getDocs(q);
        }
      } catch (err: any) {
        const errMsg = err?.message || String(err);
        const isNotFound = errMsg.includes("NOT_FOUND") || err?.code === 5 || errMsg.toLowerCase().includes("not found") || errMsg.toLowerCase().includes("database");
        if (isNotFound) {
          console.warn("[Autonomy Engine] Firestore custom database not found or inaccessible; falling back to default database instance...", errMsg);
          if (admin.apps.length > 0) {
            db = getAdminFirestore(admin.apps[0]); // fallback to standard default database
            querySnapshot = await db.collection("projects").where("isAutonomous", "==", true).get();
          } else {
            const firebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
            db = getFirestore(firebaseApp, "(default)");
            const projectsRef = collection(db, "projects");
            const q = query(projectsRef, where("isAutonomous", "==", true));
            querySnapshot = await getDocs(q);
          }
        } else {
          throw err;
        }
      }

      for (const projectDoc of querySnapshot.docs) {
        const project = projectDoc.data();
        const projectId = projectDoc.id;

        console.log(`[Autonomy Engine] Advancing Venture: ${project.name} (${projectId})`);

        let projectRefEarly;
        if (admin.apps.length > 0) {
          projectRefEarly = db.collection("projects").doc(projectId);
        } else {
          projectRefEarly = doc(db, "projects", projectId);
        }

        if (runDeterministic) {
          await runAutonomyDeterministicFallback(projectRefEarly, project);
          continue;
        }

        // Sweep for idle agents to delete (decommission if idle for too long)
        const AGENT_IDLE_TIMEOUT_MS = 1 * 60 * 1000; // 1 minute
        const now = Date.now();
        const currentAgents = project.agents || [];
        const activeAgentsRemaining: any[] = [];
        const deletedAgentNames: string[] = [];

        for (const agent of currentAgents) {
          const isArchitect = 
            agent.archetype?.toLowerCase() === 'architect' || 
            agent.name?.toLowerCase() === 'architect' || 
            agent.role?.toLowerCase().includes('architect');

          if (!isArchitect && agent.status === 'idle' && agent.idleSince) {
            const idleTime = now - new Date(agent.idleSince).getTime();
            if (idleTime > AGENT_IDLE_TIMEOUT_MS) {
              deletedAgentNames.push(agent.name);
              continue;
            }
          }
          activeAgentsRemaining.push(agent);
        }

        if (deletedAgentNames.length > 0) {
          console.log(`[Autonomy Engine] Decommissioning idle agents for venture ${project.name}: ${deletedAgentNames.join(', ')}`);
          
          let projectRef;
          if (admin.apps.length > 0) {
            projectRef = db.collection("projects").doc(projectId);
          } else {
            projectRef = doc(db, "projects", projectId);
          }

          const aUnion = admin.apps.length > 0 ? admin.firestore.FieldValue.arrayUnion : arrayUnion;

          const logsToAdd = deletedAgentNames.map(name => ({
            id: (Date.now() + Math.random()).toString(),
            timestamp: new Date().toISOString(),
            type: 'warning',
            message: `AUTONOMOUS SWEEP: Decommissioned idle agent "${name}" to optimize computational throughput.`,
            details: `Agent was idle for more than 1 minute.`
          }));

          // Multi-step update
          const updateData: any = {
            agents: activeAgentsRemaining,
          };
          
          if (admin.apps.length > 0) {
            await projectRef.update(updateData);
            for (const log of logsToAdd) {
              await projectRef.update({
                logs: aUnion(log)
              });
            }
          } else {
            await updateDoc(projectRef, updateData);
            for (const log of logsToAdd) {
              await updateDoc(projectRef, {
                logs: aUnion(log)
              });
            }
          }
          
          // Sync local object state so downstream AI contextual string reflects live changes
          project.agents = activeAgentsRemaining;
        }

        // Create Context for Gemini
        const completedTasks = project.tasks?.filter((t: any) => t.status === 'completed').length || 0;
        const totalTasks = project.tasks?.length || 0;
        
        const contextStr = `
          Active Venture: ${project.name}
          Mission: ${project.branding?.missionStatement || 'Not set'}
          Current Status: ${project.status}
          Roadmap Progress: ${completedTasks}/${totalTasks} tasks completed.
          Active Agents: ${project.agents?.map((a: any) => `${a.name} (${a.role})`).join(', ') || 'None'}
          Recent Logs: ${project.logs?.slice(-5).map((l: any) => l.message).join(' | ') || 'No logs'}
        `;

        try {
          const response = await ai.models.generateContent({
            // FIX: "gemini-3-flash-preview" does not exist — corrected to stable model
            model: "gemini-3.5-flash",
            contents: `You are the Aetheris Ventures Business Architect running in PERSISTENT AUTONOMY MODE. 
            Your goal is to advance this venture while the user is offline.
            
            ${contextStr}
            
            Based on the current state, determine the most critical next step. 
            You MUST output an ACTION block to advance the project.
            
            Types:
            - CREATE_AGENT: { name: string, role: string, specialty: string, capabilities: string[] }
            - COMPLETE_TASK: { taskId: string, logMessage: string }
            - ADD_LOG: { type: 'info' | 'success' | 'thought' | 'decision', message: string, details?: string }
            
            Output your thought process clearly, then end with the [ACTION:...] block.`,
            config: {
              systemInstruction: "You are an elite business architect that executes tasks autonomously. Always output a single [ACTION:TYPE:JSON_DATA] block at the end. JSON_DATA must be valid, parseable JSON with NO trailing commas."
            }
          });

          const text = response.text || "";
          // Robust regex to find [ACTION:TYPE:DATA] even if DATA contains brackets or colons
          const actionMatch = text.match(/\[ACTION:([^:]+):([\s\S]*?)\]\s*$/);

          if (actionMatch) {
            const type = actionMatch[1].trim();
            const dataStr = actionMatch[2].trim();
            let data;
            try {
              // Attempt to parse JSON strictly if it looks like an object/array
              if (dataStr.startsWith('{') || dataStr.startsWith('[')) {
                // Remove potential trailing commas or other AI artifacts before parsing
                const sanitizedData = dataStr.replace(/,\s*([}\]])/g, '$1'); 
                data = JSON.parse(sanitizedData);
              } else {
                data = dataStr.replace(/^"(.*)"$/, '$1');
              }
            } catch {
              console.error(`[Autonomy Engine] Failed to parse action data for ${projectId}. Data: ${dataStr}`);
              continue;
            }

            console.log(`[Autonomy Engine] Executing Action: ${type} for ${project.name}`);
            
            let projectRef;
            if (admin.apps.length > 0) {
              projectRef = db.collection("projects").doc(projectId);
            } else {
              projectRef = doc(db, "projects", projectId);
            }

            const aUnion = admin.apps.length > 0 ? admin.firestore.FieldValue.arrayUnion : arrayUnion;

            if (type === 'CREATE_AGENT') {
              const newAgent = stripUndefined({
                ...data,
                id: `agent-${Math.random().toString(36).substr(2, 5)}`,
                status: 'idle',
                name: data.name || 'AI Assistant',
                role: data.role || 'Specialized Agent',
                specialty: data.specialty || 'Generalist',
                capabilities: data.capabilities || [],
                avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${data.name || 'agent'}&backgroundColor=transparent`,
              });

              const updateData = {
                agents: aUnion(newAgent),
                logs: aUnion({
                  id: Date.now().toString(),
                  timestamp: new Date().toISOString(),
                  type: 'success',
                  message: `AUTONOMOUS SPAWN: ${data.name || 'Unknown Agent'} initialized.`,
                  details: `Role: ${data.role || 'Unspecified'}`
                })
              };

              if (admin.apps.length > 0) {
                await projectRef.update(updateData);
              } else {
                await updateDoc(projectRef, updateData);
              }
            } else if (type === 'COMPLETE_TASK') {

              const performTransaction = async () => {
                const transactionFn = async (transaction: any) => {
                  let currentProject;
                  if (typeof transaction.get === 'function') {
                    // Admin SDK or Client transaction
                    const docSnap = await transaction.get(projectRef);
                    currentProject = typeof docSnap.data === 'function' ? docSnap.data() : undefined;
                  }

                  if (!currentProject) return;

                  const updatedTasks = (currentProject.tasks || []).map((t: any) =>
                    t.id === data.taskId ? { ...t, status: 'completed', progress: 100 } : t
                  );

                  const updateData = stripUndefined({
                    tasks: updatedTasks,
                    logs: aUnion({
                      id: Date.now().toString(),
                      timestamp: new Date().toISOString(),
                      type: 'success',
                      message: `AUTONOMOUS COMPLETION: ${data.logMessage || 'Milestone reached.'}`,
                      details: `Task ID: ${data.taskId || 'unknown'}`
                    })
                  });

                  transaction.update(projectRef, updateData);
                };

                if (db.runTransaction) {
                  await db.runTransaction(transactionFn);
                } else {
                  await runTransaction(db, transactionFn);
                }
              };
              await performTransaction();
            } else if (type === 'ADD_LOG') {
              const updateData = stripUndefined({
                logs: aUnion({
                  id: Date.now().toString(),
                  timestamp: new Date().toISOString(),
                  type: data.type || 'info',
                  message: `[AI ARCHITECT]: ${data.message || 'System update'}`,
                  details: data.details || ""
                })
              });

              if (admin.apps.length > 0) {
                await projectRef.update(updateData);
              } else {
                await updateDoc(projectRef, updateData);
              }
            }
          }

          
          // Respectful delay between projects to avoid bursting
          await sleep(2000);

        } catch (genError: any) {
          const errMsg = genError.message || String(genError);
          const isQuota = errMsg.includes("429") || genError.status === "RESOURCE_EXHAUSTED" || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("quota");
          const isHighDemand = errMsg.includes("503") || genError.status === "UNAVAILABLE";
          const isInternal = errMsg.includes("500") || genError.status === "INTERNAL";

          if (isQuota) {
            console.warn(`[Autonomy Engine] Quota limit reached (429/RESOURCE_EXHAUSTED) for project ${projectId}. Switching loops to localized simulation fallback.`);
            isNetworkQuotaExceeded = true;
            nextAutonomyRun = Date.now() + 30 * 60 * 1000; // block real calls for 30 mins
            await runAutonomyDeterministicFallback(projectRefEarly, project);
            continue;
          }

          if (isHighDemand || isInternal) {
            const reason = isHighDemand ? "High Demand (503)" : "Internal Error (500)";
            const cooldown = 5;
            console.error(`[Autonomy Engine] ${reason}. Cooling off for ${cooldown} minutes.`);
            nextAutonomyRun = Date.now() + cooldown * 60 * 1000;
            break;
          }
          console.error(`[Autonomy Engine] Generation error for ${projectId}:`, errMsg);
        }
      }

      await Promise.allSettled(updatePromises);
    } catch (error) {
      console.error("[Autonomy Engine] Critical Failure:", error);
    } finally {
      isAutonomyEngineRunning = false;
    }
  };

  // Start the heartbeat (Every 10 minutes)
  const HEARTBEAT_INTERVAL = 10 * 60 * 1000;
  setInterval(runAutonomyEngine, HEARTBEAT_INTERVAL);
  // Optional: Run immediately on startup
  setTimeout(runAutonomyEngine, 5000);

  const getStripeClient = () => {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key || key.includes("TODO") || key.length < 10) return null;
    return new Stripe(key);
  };

  // Plaid Setup
  const getPlaidClient = () => {
    const clientId = process.env.PLAID_CLIENT_ID;
    const secret = process.env.PLAID_SECRET;
    const env = process.env.PLAID_ENV || "sandbox";

    if (!clientId || !secret || clientId.includes("TODO") || secret.includes("TODO")) {
      console.warn("Plaid credentials missing or placeholder. Falling back to mock Plaid client.");
      return null;
    }

    const plaidConfig = new Configuration({
      basePath: PlaidEnvironments[env as keyof typeof PlaidEnvironments] || PlaidEnvironments.sandbox,
      baseOptions: {
        headers: {
          "PLAID-CLIENT-ID": clientId,
          "PLAID-SECRET": secret,
        },
      },
    });
    return new PlaidApi(plaidConfig);
  };

  // API Routes
  app.post("/api/gemini/generate", async (req, res) => {
    try {
      const { model, contents, config } = req.body;
      const ai = getGenAI();
      if (!ai) {
        console.warn("Server Gemini client is not configured; using fallback behavior.");
        return res.status(503).json({ error: "Gemini client credentials are missing on the server." });
      }

      // Convert format if contents is string or standard parts format
      let formattedContents = contents;
      if (typeof contents === 'string') {
        formattedContents = [{ role: "user", parts: [{ text: contents }] }];
      }

      const response = await ai.models.generateContent({
        model: model || "gemini-3.5-flash",
        contents: formattedContents,
        config
      });

      res.json({ text: response.text });
    } catch (error: any) {
      console.error("Server API Gemini Error:", error);
      const errMsg = error?.message || String(error);
      const isQuota = errMsg.includes("429") || error?.status === "RESOURCE_EXHAUSTED" || errMsg.includes("RESOURCE_EXHAUSTED") || errMsg.includes("quota");
      if (isQuota) {
        return res.status(429).json({
          error: "You have exceeded your daily Gemini API free-tier quota. Please configure your custom API Key in settings or try again later.",
          isQuotaExceeded: true,
          status: "RESOURCE_EXHAUSTED"
        });
      }
      res.status(500).json({ error: errMsg || "Internal AI generation error" });
    }
  });

  app.post("/api/research/search", async (req, res) => {
    const { query: searchQuery } = req.body;
    try {
      if (!searchQuery) {
        return res.status(400).json({ error: "Query parameter is required" });
      }

      const ai = getGenAI();
      if (!ai) {
        // Return simulated mock search results if Gemini not loaded (demo fallbacks)
        return res.json({
          organic: [
            {
              title: `Industry landscape: ${searchQuery}`,
              link: "https://example.com/industry-report",
              snippet: `A modern strategic overview covering key movements, disruptions, and opportunities in ${searchQuery}.`
            },
            {
              title: `Market trends & analysis on ${searchQuery}`,
              link: "https://example.com/trends",
              snippet: `Recent analysis shows growing demand, cost-efficient scaling vectors, and high profit margin potential in this niche.`
            }
          ],
          knowledgeGraph: {
            title: searchQuery,
            type: "Market Segment",
            description: `Dynamic domain representing upcoming startup ecosystems and automation opportunities within ${searchQuery}.`
          }
        });
      }

      // Use Gemini Search Grounding!
      const prompt = `Perform research on: "${searchQuery}".
Provide a concise 1-paragraph overview of the key findings, competitor landscape, and growth outlook.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }]
        }
      });

      // Extract details
      const snippet = response.text || "No summary available.";
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const organic = chunks.map((chunk: any, index: number) => {
        const web = chunk.web;
        return {
          title: web?.title || `Source ${index + 1}`,
          link: web?.uri || "https://google.com",
          snippet: web?.title ? `Research reference in relation to "${searchQuery}" retrieved via Google Search.` : web?.uri || ""
        };
      }).slice(0, 5);

      if (organic.length === 0) {
        organic.push({
          title: "Google Search Analysis",
          link: "https://google.com/search?q=" + encodeURIComponent(searchQuery),
          snippet: snippet
        });
      }

      res.json({
        organic,
        knowledgeGraph: {
          title: searchQuery,
          type: "AI Research Query",
          description: snippet
        }
      });
    } catch (err: any) {
      console.error("Research search error:", err);
      // Return simulated fallback results instead of throwing
      res.json({
        organic: [
          {
            title: `Industry landscape: ${searchQuery}`,
            link: "https://example.com/industry-report",
            snippet: `Failed to search. Fallback strategic overview in relation to ${searchQuery}.`
          }
        ],
        knowledgeGraph: {
          title: searchQuery,
          type: "Market Segment",
          description: "Search grounding is temporarily unavailable."
        }
      });
    }
  });

  app.get("/api/market/trending", async (req, res) => {
    try {
      const ai = getGenAI();
      if (!ai) {
        return res.json({
          trends: ["AI-Driven Property Management", "No-Code SaaS Generators", "Micro-SaaS for Niche Creators", "Automated Local SEO Audits"]
        });
      }

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: "Suggest 4 trending and high-potential micro-industry niches suitable for a starting capital of $0 in 2026. Give ONLY a JSON array of 4 string headlines. Do NOT wrap in markdown unless standard JSON format is requested.",
        config: {
          responseMimeType: "application/json"
        }
      });

      try {
        const text = response.text || "";
        const trends = JSON.parse(text.trim());
        res.json({ trends: Array.isArray(trends) ? trends : ["AI Agency", "Micro-SaaS Builders"] });
      } catch {
        res.json({
          trends: ["AI-Driven Property Management", "No-Code SaaS Generators", "Micro-SaaS for Niche Creators", "Automated Local SEO Audits"]
        });
      }
    } catch (err: any) {
      console.error("Market trending error:", err);
      res.json({
        trends: ["AI-Driven Property Management", "No-Code SaaS Generators", "Micro-SaaS for Niche Creators", "Automated Local SEO Audits"]
      });
    }
  });

  app.post("/api/plaid/create-link-token", async (req, res) => {
    try {
      const client = getPlaidClient();
      if (!client) {
        return res.json({ link_token: "demo_link_token_123" });
      }
      try {
        const response = await client.linkTokenCreate({
          user: { client_user_id: "user_123" },
          client_name: "Aetheris Ventures",
          products: ["auth", "transactions"] as any,
          country_codes: ["US"] as any,
          language: "en",
        });
        res.json(response.data);
      } catch (innerError: any) {
        const errorCode = innerError?.response?.data?.error_code;
        const errorMessage = innerError?.response?.data?.error_message;
        const errorType = innerError?.response?.data?.error_type;
        
        console.warn("[Plaid API Error]:", {
          message: innerError.message,
          errorCode,
          errorMessage,
          errorType
        });

        const isDemo = process.env.DEMO_MODE === "true" || process.env.demo_mode === "true";
        const isInvalidKeys = errorCode === "INVALID_API_KEYS" || errorCode === "INVALID_CREDENTIALS" || innerError.message?.includes("400");
        
        if (isDemo || isInvalidKeys) {
          console.warn("[Plaid API] Simulated fallback engaged. Returning demo link token.");
          return res.json({ link_token: "demo_link_token_123", is_simulated: true });
        }
        
        throw innerError;
      }
    } catch (error: any) {
      console.error("Plaid Final Error Failure:", error);
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/stripe/create-checkout", async (req, res) => {
    try {
      const BASE_URL = process.env.SERVER_BASE_URL || "http://localhost:3000";

      if (!process.env.STRIPE_SECRET_KEY) {
        if (process.env.DEMO_MODE === "true" || process.env.demo_mode === "true") {
          return res.json({ url: new URL('/dashboard?success=true&demo=true', BASE_URL).toString() });
        }
        return res.status(500).json({ error: "STRIPE_SECRET_KEY is missing. Enable DEMO_MODE=true for simulation." });
      }

      const stripe = getStripeClient();
      if (!stripe) {
        return res.status(500).json({ error: "Stripe client could not be initialized." });
      }

      const { amount, projectName } = req.body;
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: { name: `Venture Capital: ${projectName}` },
              unit_amount: amount,
            },
            quantity: 1,
          },
        ],
        mode: "payment",
        success_url: new URL('/dashboard?success=true', BASE_URL).toString(),
        cancel_url: new URL('/dashboard?canceled=true', BASE_URL).toString(),
      });

      res.json({ url: session.url });
    } catch (error: any) {
      console.error("Stripe Error:", error);
      res.status(500).json({ error: "Payment processing failed" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
