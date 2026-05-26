import { StateCreator } from 'zustand';
import { AppState } from '../useStore';
import { Project, BusinessIdea, Task, Agent } from '../../types';
import { db, OperationType, handleFirestoreError } from '../../lib/firebase';
import { addDoc, collection, doc, updateDoc, deleteDoc, arrayUnion, runTransaction } from 'firebase/firestore';
import { suggestTasks, specializeAgents } from '../../services/gemini';

export interface ProjectSlice {
  projects: Project[];
  setProjects: (projects: Project[] | ((prev: Project[]) => Project[])) => void;
  selectedProject: Project | null;
  setSelectedProject: (project: Project | null) => void;
  
  deleteProject: (projectId: string) => Promise<void>;
  startProject: (idea: BusinessIdea) => Promise<void>;
  handleUpdateTasks: (projectId: string, updatedTasks: Task[]) => Promise<void>;
  updateAgent: (projectId: string, agentId: string, updates: Partial<Agent>) => Promise<void>;
  deleteAgent: (projectId: string, agentId: string) => Promise<void>;
  updateVentureBranding: (brandingUpdates: Partial<NonNullable<Project['branding']>>) => Promise<void>;
  toggleAutonomy: (projectId: string) => Promise<void>;
  addProjectLog: (projectId: string, type: 'info' | 'success' | 'thought' | 'decision' | 'error', message: string, details?: string) => Promise<void>;
  createAgent: (projectId: string, agent: { name: string, role: string, specialty: string, capabilities: string[] }) => Promise<void>;
  completeTask: (projectId: string, taskId: string, logMessage?: string) => Promise<void>;
}

export const createProjectSlice: StateCreator<AppState, [], [], ProjectSlice> = (set, get) => ({
  projects: [],
  setProjects: (projects) => set((state) => {
    const nextProjects = typeof projects === 'function' ? projects(state.projects) : projects;
    let nextSelected = state.selectedProject;
    if (state.selectedProject) {
      const updated = nextProjects.find(p => p.id === state.selectedProject.id);
      if (updated) {
        nextSelected = updated;
      }
    }
    return {
      projects: nextProjects,
      selectedProject: nextSelected
    };
  }),
  selectedProject: null,
  setSelectedProject: (project) => set({ selectedProject: project }),

  addProjectLog: async (projectId: string, type, message, details) => {
    const newLog: any = {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date().toISOString(),
      type,
      message
    };
    if (details !== undefined) {
      newLog.details = details;
    }

    try {
      const projectRef = doc(db, 'projects', projectId);
      await updateDoc(projectRef, { logs: arrayUnion(newLog) });
    } catch (error) {
      console.error("Failed to add log:", error);
    }
  },

  createAgent: async (projectId: string, agentData) => {
    const newAgent = {
      ...agentData,
      id: `agent-${Math.random().toString(36).substr(2, 5)}`,
      status: 'idle' as const,
      idleSince: new Date().toISOString(),
      avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${agentData.name}&backgroundColor=transparent`,
    };

    const newLog = {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: new Date().toISOString(),
      type: 'success' as const,
      message: `New Agent Spawned: ${agentData.name}`,
      details: `Role: ${agentData.role} | Specialty: ${agentData.specialty}`
    };

    try {
      const projectRef = doc(db, 'projects', projectId);
      await updateDoc(projectRef, { 
        agents: arrayUnion(newAgent),
        logs: arrayUnion(newLog)
      });
    } catch (error) {
      console.error("Failed to create agent:", error);
    }
  },

  completeTask: async (projectId: string, taskId: string, logMessage) => {
    try {
      const projectRef = doc(db, 'projects', projectId);
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(projectRef);
        if (!snap.exists()) {
          throw new Error("Project does not exist!");
        }
        const currentData = snap.data() as Project;
        const currentTasks = currentData.tasks || [];
        const updatedTasks = currentTasks.map(t => 
          t.id === taskId ? { ...t, status: 'completed', progress: 100 } : t
        );
        
        const updateObj: Record<string, any> = { tasks: updatedTasks };
        
        if (logMessage) {
          const newLog = {
            id: Math.random().toString(36).substr(2, 9),
            timestamp: new Date().toISOString(),
            type: 'success',
            message: logMessage
          };
          updateObj.logs = arrayUnion(newLog);
        }
        
        transaction.update(projectRef, updateObj);
      });
    } catch (error) {
      console.error("Failed to complete task:", error);
    }
  },

  updateAgent: async (projectId: string, agentId: string, updates: Partial<Agent>) => {
    // Optimistic update in store for immediate snappiness
    const { projects } = get();
    const project = projects.find(p => p.id === projectId);
    if (project) {
      const updatedAgentsOptimistic = project.agents.map(a => {
        if (a.id === agentId) {
          const nextStatus = updates.status !== undefined ? updates.status : a.status;
          let idleSince = a.idleSince;
          if (nextStatus === 'idle') {
            if (a.status !== 'idle' || !idleSince) {
              idleSince = new Date().toISOString();
            }
          } else {
            idleSince = undefined;
          }
          return { ...a, ...updates, idleSince };
        }
        return a;
      });
      set((state) => ({
        projects: state.projects.map(p => p.id === projectId ? { ...p, agents: updatedAgentsOptimistic } : p),
        selectedProject: state.selectedProject?.id === projectId ? { ...state.selectedProject, agents: updatedAgentsOptimistic } : state.selectedProject
      }));
    }

    try {
      const projectRef = doc(db, 'projects', projectId);
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(projectRef);
        if (!snap.exists()) return;
        const currentData = snap.data() as Project;
        const updatedAgents = (currentData.agents || []).map(a => {
          if (a.id === agentId) {
            const nextStatus = updates.status !== undefined ? updates.status : a.status;
            let idleSince = a.idleSince;
            if (nextStatus === 'idle') {
              if (a.status !== 'idle' || !idleSince) {
                idleSince = new Date().toISOString();
              }
            } else {
              idleSince = undefined;
            }
            return { ...a, ...updates, idleSince };
          }
          return a;
        });
        transaction.update(projectRef, { agents: updatedAgents });
      });
    } catch (error) {
      console.error("Failed to update agent:", error);
    }
  },

  deleteAgent: async (projectId: string, agentId: string) => {
    const { projects } = get();
    const project = projects.find(p => p.id === projectId);
    const agentName = project?.agents?.find(a => a.id === agentId)?.name || 'Agent';

    if (project) {
      const updatedAgentsOptimistic = project.agents.filter(a => a.id !== agentId);
      set((state) => ({
        projects: state.projects.map(p => p.id === projectId ? { ...p, agents: updatedAgentsOptimistic } : p),
        selectedProject: state.selectedProject?.id === projectId ? { ...state.selectedProject, agents: updatedAgentsOptimistic } : state.selectedProject
      }));
    }

    try {
      const projectRef = doc(db, 'projects', projectId);
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(projectRef);
        if (!snap.exists()) return;
        const currentData = snap.data() as Project;
        const updatedAgents = (currentData.agents || []).filter(a => a.id !== agentId);
        
        const newLog = {
          id: Math.random().toString(36).substr(2, 9),
          timestamp: new Date().toISOString(),
          type: 'warning' as const,
          message: `Decommissioned Agent: ${agentName}`,
          details: `Agent was removed from the active grid.`
        };

        transaction.update(projectRef, { 
          agents: updatedAgents,
          logs: arrayUnion(newLog)
        });
      });
    } catch (error) {
      console.error("Failed to delete agent:", error);
    }
  },

  deleteProject: async (projectId: string) => {
    try {
      await deleteDoc(doc(db, 'projects', projectId));
      const state = get();
      if (state.selectedProject?.id === projectId) {
        set({ selectedProject: null, activeTab: 'idea-lab' });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `projects/${projectId}`);
    }
  },

  startProject: async (idea: BusinessIdea) => {
    const { currentUser, refinedTemplates } = get();
    if (!currentUser) {
      set({ showOnboarding: true });
      return;
    }

    try {
      const newProjectRef = collection(db, 'projects');
      const docRef = await addDoc(newProjectRef, {
        uid: currentUser.uid,
        name: idea.branding?.selectedName || idea.title,
        description: idea.description,
        tags: idea.tags,
        status: 'ideation',
        healthScore: 100,
        revenue: 0,
        growth: 0,
        createdAt: new Date().toISOString(),
        agents: [],
        tasks: [],
        branding: idea.branding || null,
        logs: [{
          id: Date.now().toString(),
          timestamp: new Date().toISOString(),
          type: 'info',
          message: `Project initialized: ${idea.branding?.selectedName || idea.title}`
        }]
      });

      const projectId = docRef.id;

      // Handle template repopulation
      const isTemplate = refinedTemplates.some(t => t.id === idea.id);
      if (isTemplate) {
        // Remove the used template
        set(state => ({
          refinedTemplates: state.refinedTemplates.filter(t => t.id !== idea.id)
        }));
        // Generate a replacement
        get().handleGenerateRefinedTemplates(1);
      }

      // Generate Tasks via Gemini
      suggestTasks(idea.title, idea.description, 'ideation').then(async (suggestedTasks) => {
        if (suggestedTasks && suggestedTasks.length > 0) {
          const tasksWithIds = suggestedTasks.map(t => ({
            ...t,
            id: Math.random().toString(36).substr(2, 9),
            status: 'pending',
            progress: 0
          }));
          const projectRef = doc(db, 'projects', projectId);
          await updateDoc(projectRef, { tasks: tasksWithIds });
        }
      });

      // Generate Agents via Gemini
      specializeAgents(idea.title, idea.description).then(async (specializations) => {
        if (specializations) {
          const agentsArray = [
            {
              id: 'architect-1',
              name: 'Aiden',
              role: 'Architect',
              status: 'idle',
              avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=Aiden&backgroundColor=transparent',
              ...specializations.architect
            },
            {
              id: 'coder-1',
              name: 'Cipher',
              role: 'Coder',
              status: 'working',
              currentTask: 'Waiting for environment setup',
              avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=Cipher&backgroundColor=transparent',
              ...specializations.coder
            },
            {
              id: 'marketer-1',
              name: 'Maya',
              role: 'Marketer',
              status: 'waiting-for-input',
              currentTask: 'Needs target audience confirmation',
              avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=Maya&backgroundColor=transparent',
              ...specializations.marketer
            }
          ];
          const projectRef = doc(db, 'projects', projectId);
          await updateDoc(projectRef, { agents: agentsArray });
        }
      });
      
      const state = get();
      const newProjectObj = state.projects.find(p => p.id === projectId);
      if (newProjectObj) {
        set({ selectedProject: newProjectObj, activeTab: 'dashboard' });
      } else {
        set({ activeTab: 'dashboard' }); // Will sync when Firebase listener runs
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'projects');
    }
  },

  handleUpdateTasks: async (projectId: string, updatedTasks: Task[]) => {
    try {
      const projectRef = doc(db, 'projects', projectId);
      await updateDoc(projectRef, { tasks: updatedTasks });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `projects/${projectId}`);
    }
  },

  updateVentureBranding: async (brandingUpdates: Partial<NonNullable<Project['branding']>>) => {
    const { selectedProject } = get();
    if (!selectedProject) return;
    try {
      const projectRef = doc(db, 'projects', selectedProject.id);
      await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(projectRef);
        if (!snap.exists()) return;
        const currentProject = snap.data() as Project;
        const updatedBranding = {
          ...(currentProject.branding || {}),
          ...brandingUpdates
        };
        transaction.update(projectRef, { branding: updatedBranding });
      });
      set({ selectedProject: { ...selectedProject, branding: { ...(selectedProject.branding || {}), ...brandingUpdates } } });
    } catch (error) {
      console.error("Failed to persist branding", error);
    }
  },

  toggleAutonomy: async (projectId: string) => {
    const { projects } = get();
    const project = projects.find(p => p.id === projectId);
    if (!project) return;

    const newValue = !project.isAutonomous;

    // Optimistic update
    set((state) => ({
      projects: state.projects.map(p => p.id === projectId ? { ...p, isAutonomous: newValue } : p),
      selectedProject: state.selectedProject?.id === projectId ? { ...state.selectedProject, isAutonomous: newValue } : state.selectedProject
    }));

    try {
      const projectRef = doc(db, 'projects', projectId);
      await updateDoc(projectRef, { isAutonomous: newValue });
    } catch (error) {
      console.error("Failed to toggle autonomy:", error);
    }
  }
});
