import { GoogleGenAI } from "@google/genai";
import { collection, query, where, getDocs, updateDoc, doc, arrayUnion, Firestore } from "firebase/firestore";
import { Agent, Task, LogEntry } from "../types";

const getGenAI = () => {
  const apiKey = process.env.GEMMY_3 || process.env.GEMINI_API_KEY || process.env.gemini_api_key;
  if (!apiKey || apiKey === "free" || apiKey.length < 10) return null;
  return new GoogleGenAI({ apiKey });
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const stripUndefined = (obj: unknown): unknown => {
  if (Array.isArray(obj)) {
    return obj.map(stripUndefined);
  } else if (obj !== null && typeof obj === 'object') {
    return Object.entries(obj as Record<string, unknown>).reduce((acc: Record<string, unknown>, [key, value]) => {
      if (value !== undefined) {
        acc[key] = stripUndefined(value);
      }
      return acc;
    }, {});
  }
  return obj;
};

let nextAutonomyRun = 0;

export const startAutonomyEngine = (db: Firestore) => {
  const runAutonomyEngine = async () => {
    if (Date.now() < nextAutonomyRun) return;

    console.log("[Autonomy Engine] Heartbeat: Checking for autonomous ventures...");
    const ai = getGenAI();
    if (!ai) {
      console.warn("[Autonomy Engine] Gemini API Key missing. Background activity suspended.");
      return;
    }

    try {
      const projectsRef = collection(db, "projects");
      const q = query(projectsRef, where("isAutonomous", "==", true));
      const querySnapshot = await getDocs(q);

      for (const projectDoc of querySnapshot.docs) {
        const project = projectDoc.data();
        const projectId = projectDoc.id;

        console.log(`[Autonomy Engine] Advancing Venture: ${project.name} (${projectId})`);

        // Sweep for idle agents to delete (decommission if idle for too long)
        const AGENT_IDLE_TIMEOUT_MS = 1 * 60 * 1000; // 1 minute
        const now = Date.now();
        const currentAgents = (project.agents as Agent[]) || [];
        const activeAgentsRemaining: Agent[] = [];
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
          
          const projectRef = doc(db, "projects", projectId);
          const logsToAdd = deletedAgentNames.map(name => ({
            id: (Date.now() + Math.random()).toString(),
            timestamp: new Date().toISOString(),
            type: 'warning' as const,
            message: `AUTONOMOUS SWEEP: Decommissioned idle agent "${name}" to optimize computational throughput.`,
            details: `Agent was idle for more than 1 minute.`
          }));

          // Update Firestore
          await updateDoc(projectRef, {
            agents: activeAgentsRemaining
          });
          
          for (const log of logsToAdd) {
            await updateDoc(projectRef, {
              logs: arrayUnion(log)
            });
          }
          
          // Sync local object state so downstream AI contextual string reflects live changes
          project.agents = activeAgentsRemaining;
        }

        // Create Context for Gemini
        const completedTasks = (project.tasks as Task[])?.filter((t: Task) => t.status === 'completed').length || 0;
        const totalTasks = (project.tasks as Task[])?.length || 0;
        
        const contextStr = `
          Active Venture: ${project.name}
          Mission: ${project.branding?.missionStatement || 'Not set'}
          Current Status: ${project.status}
          Roadmap Progress: ${completedTasks}/${totalTasks} tasks completed.
          Active Agents: ${(project.agents as Agent[])?.map((a: Agent) => `${a.name} (${a.role})`).join(', ') || 'None'}
          Recent Logs: ${(project.logs as LogEntry[])?.slice(-5).map((l: LogEntry) => l.message).join(' | ') || 'No logs'}
        `;

        try {
          const response = await ai.models.generateContent({
            model: "gemini-3.1-pro-preview",
            contents: `You are the Aetheris Ventures Business Architect running in PERSISTENT AUTONOMY MODE. 
            Your goal is to advance this venture while the user is offline.
            
            ${contextStr}
            
            Based on the current state, determine the most critical next step. 
            You MUST output an ACTION block to advance the project.
            
            Types:
            - CREATE_AGENT: { name: string, role: string, specialty: string, capabilities: string[] }
            - UPDATE_AGENT_STATUS: { agentId: string, status: 'idle' | 'working' | 'waiting-for-input', currentTask: string }
            - COMPLETE_TASK: { taskId: string, logMessage: string }
            - ADD_LOG: { type: 'info' | 'success' | 'thought' | 'decision', message: string, details?: string }
            
            Output your thought process clearly, then end with the [ACTION:...] block.`,
            config: {
              systemInstruction: "You are an elite business architect that executes tasks autonomously. Always output a single [ACTION:TYPE:JSON_DATA] block at the end. JSON_DATA must be valid, parseable JSON with NO trailing commas."
            }
          });

          const text = response.text || "";
          const actionIndex = text.lastIndexOf('[ACTION:');
          let actionMatch = false;
          let type = '';
          let dataStr = '';
          let sanitizedStr = '';

          if (actionIndex !== -1) {
            const actionStr = text.substring(actionIndex);
            const match = actionStr.match(/\[ACTION:([^:]+):([\s\S]*)/);
            if (match) {
              type = match[1].trim();
              dataStr = match[2].trim();
              const lastBracket = dataStr.lastIndexOf(']');
              if (lastBracket !== -1) {
                dataStr = dataStr.substring(0, lastBracket).trim();
              }
              sanitizedStr = dataStr.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/\s*```$/, '').trim();
              actionMatch = true;
            }
          }

          if (actionMatch) {
            let data: any;
            try {
              if (sanitizedStr.startsWith('{') || sanitizedStr.startsWith('[')) {
                if (sanitizedStr.includes('\\"')) {
                  sanitizedStr = sanitizedStr.replace(/\\"/g, '"');
                }
                data = JSON.parse(sanitizedStr);
              } else if (sanitizedStr === 'true' || sanitizedStr === 'false') {
                data = sanitizedStr === 'true';
              } else {
                data = sanitizedStr.replace(/^"(.*)"$/, '$1');
              }
            } catch (e) {
              const firstBrace = sanitizedStr.indexOf('{');
              const lastBrace = sanitizedStr.lastIndexOf('}');
              
              let parsedFallback = false;
              const superSanitized = sanitizedStr.replace(/\\/g, '');
              const sFirstBrace = superSanitized.indexOf('{');
              const sLastBrace = superSanitized.lastIndexOf('}');

              if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
                try {
                  data = JSON.parse(sanitizedStr.substring(firstBrace, lastBrace + 1));
                  parsedFallback = true;
                } catch {
                  // Fallback json parse failed
                }
              }
              if (!parsedFallback && sFirstBrace !== -1 && sLastBrace !== -1 && sLastBrace > sFirstBrace) {
                try {
                  data = JSON.parse(superSanitized.substring(sFirstBrace, sLastBrace + 1));
                  parsedFallback = true;
                } catch {
                  // Fallback super sanitized string json parse failed
                }
              }
              
              if (!parsedFallback) {
                console.error(`[Autonomy Engine] Failed to parse action data for ${projectId}. Data: ${dataStr}`, e);
                continue;
              }
            }

            console.log(`[Autonomy Engine] Executing Action: ${type} for ${project.name}`);
            
            const projectRef = doc(db, "projects", projectId);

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
              await updateDoc(projectRef, { 
                agents: arrayUnion(newAgent),
                logs: arrayUnion({
                  id: Date.now().toString(),
                  timestamp: new Date().toISOString(),
                  type: 'success',
                  message: `AUTONOMOUS SPAWN: ${data.name || 'Unknown Agent'} initialized.`,
                  details: `Role: ${data.role || 'Unspecified'}`
                })
              });
            } else if (type === 'UPDATE_AGENT_STATUS') {
              const updatedAgents = ((project.agents || []) as Agent[]).map((a: Agent) => 
                a.id === data.agentId ? { ...a, status: data.status, currentTask: data.currentTask } : a
              );
              await updateDoc(projectRef, { agents: updatedAgents });
            } else if (type === 'COMPLETE_TASK') {
              const updatedTasks = ((project.tasks || []) as Task[]).map((t: Task) => 
                t.id === data.taskId ? { ...t, status: 'completed', progress: 100 } : t
              );
              await updateDoc(projectRef, stripUndefined({ 
                tasks: updatedTasks,
                logs: arrayUnion({
                  id: Date.now().toString(),
                  timestamp: new Date().toISOString(),
                  type: 'success',
                  message: `AUTONOMOUS COMPLETION: ${data.logMessage || 'Milestone reached.'}`,
                  details: `Task ID: ${data.taskId || 'unknown'}`
                })
              }));
            } else if (type === 'ADD_LOG') {
              await updateDoc(projectRef, stripUndefined({ 
                logs: arrayUnion({
                  id: Date.now().toString(),
                  timestamp: new Date().toISOString(),
                  type: data.type || 'info',
                  message: `[AI ARCHITECT]: ${data.message || 'System update'}`,
                  details: data.details || ""
                })
              }));
            }
          }
          
          // Respectful delay between projects to avoid bursting
          await sleep(2000);

        } catch (genError: unknown) {
          const gErr = genError as { message?: string; status?: string };
          const isQuota = gErr.message?.includes("429") || gErr.status === "RESOURCE_EXHAUSTED";
          const isHighDemand = gErr.message?.includes("503") || gErr.status === "UNAVAILABLE";
          const isInternal = gErr.message?.includes("500") || gErr.status === "INTERNAL";

          if (isQuota || isHighDemand || isInternal) {
            const reason = isQuota ? "Quota (429)" : isHighDemand ? "High Demand (503)" : "Internal Error (500)";
            const cooldown = isQuota ? 2 : 5;
            console.error(`[Autonomy Engine] ${reason}. Cooling off for ${cooldown} minutes.`);
            nextAutonomyRun = Date.now() + cooldown * 60 * 1000;
            break;
          }
          console.error(`[Autonomy Engine] Generation error for ${projectId}:`, gErr.message);
        }
      }
    } catch (error) {
      console.error("[Autonomy Engine] Critical Failure:", error);
    }
  };

  const HEARTBEAT_INTERVAL = 10 * 60 * 1000;
  setInterval(runAutonomyEngine, HEARTBEAT_INTERVAL);
  setTimeout(runAutonomyEngine, 5000);
};
