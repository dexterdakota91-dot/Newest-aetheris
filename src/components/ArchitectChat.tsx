import React, { useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bot, ChevronRight, Zap, Compass, Sparkles, Wand2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LoadingIndicator } from './LoadingIndicator';
import { useStore } from '../store/useStore';
import { suggestTasks, generateBranding } from '../services/gemini';

/**
 * Render a floating Architect chat UI that displays message history, an input bar, project progress, and an autonomy toggle; when autonomy is enabled, model messages containing `[ACTION:TYPE:DATA]` directives are parsed and executed.
 *
 * The component auto-scrolls to the latest message, shows actionable strategy cards for model messages (with a manual "Execute Strategy" button when autonomy is off), and invokes project-related side effects (e.g., updating mission/branding, generating roadmaps, creating agents, completing tasks, adding logs) in response to parsed actions.
 *
 * @returns The chat component's JSX element
 */
export function ArchitectChat() {
  const { 
    isChatOpen, setIsChatOpen, 
    chatMessages, 
    chatInput, setChatInput, 
    isChatLoading,
    handleSendMessage,
    selectedProject,
    setProjects,
    projects,
    addProjectLog,
    createAgent,
    completeTask,
    updateAgent,
    toggleAutonomy
  } = useStore();

  const isAutonomous = selectedProject?.isAutonomous || false;
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isChatOpen) {
      scrollToBottom();
    }
  }, [chatMessages, isChatLoading, isChatOpen]);

  const parseAction = React.useCallback((text: string) => {
    const actionIndex = text.lastIndexOf('[ACTION:');
    if (actionIndex === -1) return null;
    
    const actionStr = text.substring(actionIndex);
    const match = actionStr.match(/\[ACTION:([^:]+):([\s\S]*)/);
    
    if (match) {
      const type = match[1].trim();
      let dataStr = match[2].trim();
      
      const lastBracket = dataStr.lastIndexOf(']');
      if (lastBracket !== -1) {
        dataStr = dataStr.substring(0, lastBracket).trim();
      }

      let sanitizedStr = dataStr.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/\s*```$/, '').trim();

      try {
        let data: any = sanitizedStr;
        if (sanitizedStr.startsWith('{') || sanitizedStr.startsWith('[')) {
          // If we see literal backslash-quotes, remove the backslashes
          if (sanitizedStr.includes('\\"')) {
            sanitizedStr = sanitizedStr.replace(/\\"/g, '"');
          }
          data = JSON.parse(sanitizedStr);
        } else if (sanitizedStr === 'true' || sanitizedStr === 'false') {
          data = sanitizedStr === 'true';
        } else {
          data = sanitizedStr.replace(/^"(.*)"$/, '$1');
        }
        return { type, data };
      } catch (e) {
        // Fallback: try removing ALL backslashes if parsing still failed
        try {
          const superSanitized = sanitizedStr.replace(/\\/g, '');
          const firstBrace = superSanitized.indexOf('{');
          const lastBrace = superSanitized.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
             return { type, data: JSON.parse(superSanitized.substring(firstBrace, lastBrace + 1)) };
          }
          
          const firstBracket = superSanitized.indexOf('[');
          const lastBracketMatch = superSanitized.lastIndexOf(']');
          if (firstBracket !== -1 && lastBracketMatch !== -1 && lastBracketMatch > firstBracket) {
             return { type, data: JSON.parse(superSanitized.substring(firstBracket, lastBracketMatch + 1)) };
          }
        } catch {
          // Parse fallback failed
        }

        console.error("Action parse error:", e, "Data string:", dataStr);
        return null;
      }
    }
    return null;
  }, []);

  const executeAction = React.useCallback(async (action: { type: string, data: any }) => {
    if (!selectedProject) return;

    try {
      if (action.type === 'UPDATE_MISSION') {
        const updatedProjects = projects.map(p => 
          p.id === selectedProject.id 
            ? { ...p, branding: { ...p.branding, missionStatement: action.data } }
            : p
        );
        setProjects(updatedProjects);
        useStore.getState().setSelectedProject(updatedProjects.find(p => p.id === selectedProject.id) || null);
      } else if (action.type === 'GENERATE_ROADMAP') {
        const tasks = await suggestTasks(selectedProject.name, selectedProject.description, selectedProject.status);
        const updatedProjects = projects.map(p => 
          p.id === selectedProject.id 
            ? { ...p, tasks: tasks }
            : p
        );
        setProjects(updatedProjects);
        useStore.getState().setSelectedProject(updatedProjects.find(p => p.id === selectedProject.id) || null);
      } else if (action.type === 'REFRESH_BRANDING') {
        const branding = await generateBranding(selectedProject.name, selectedProject.description);
        const updatedProjects = projects.map(p => 
          p.id === selectedProject.id 
            ? { ...p, branding: { ...p.branding, ...branding } }
            : p
        );
        setProjects(updatedProjects);
        useStore.getState().setSelectedProject(updatedProjects.find(p => p.id === selectedProject.id) || null);
      } else if (action.type === 'CREATE_AGENT') {
        await createAgent(selectedProject.id, action.data);
      } else if (action.type === 'UPDATE_AGENT_STATUS') {
        await updateAgent(selectedProject.id, action.data.agentId, {
          status: action.data.status,
          currentTask: action.data.currentTask
        });
      } else if (action.type === 'COMPLETE_TASK') {
        await completeTask(selectedProject.id, action.data.taskId, action.data.logMessage);
      } else if (action.type === 'ADD_LOG') {
        await addProjectLog(selectedProject.id, action.data.type, action.data.message, action.data.details);
      }
    } catch (error) {
      console.error("Action execution failed", error);
    }
  }, [selectedProject, projects, setProjects, createAgent, updateAgent, completeTask, addProjectLog]);

  // Autonomous Execution Trigger
  useEffect(() => {
    if (isAutonomous && chatMessages.length > 0 && !isChatLoading) {
      const lastMessage = chatMessages[chatMessages.length - 1];
      if (lastMessage.role === 'model') {
        const action = parseAction(lastMessage.text);
        if (action) {
          executeAction(action);
        }
      }
    }
  }, [chatMessages, isAutonomous, isChatLoading, parseAction, executeAction]);

  const cleanText = (text: string) => {
    return text.replace(/\[ACTION:.*\]/, '').trim();
  };

  const getProgress = () => {
    if (!selectedProject) return 0;
    const completed = selectedProject.tasks?.filter(t => t.status === 'completed').length || 0;
    const total = selectedProject.tasks?.length || 1;
    return Math.round((completed / total) * 100);
  };

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-full max-w-2xl px-4">
      <AnimatePresence mode="wait">
        {isChatOpen ? (
          <motion.div 
            key="expanded"
            initial={{ y: 20, opacity: 0, scale: 0.95 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.95 }}
            className="bg-background/80 backdrop-blur-xl border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[60vh]"
          >
            {/* Header / Journey Tracker */}
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-primary/5">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center animate-pulse">
                  <Bot className="text-primary" size={18} />
                </div>
                <div>
                  <span className="font-bold font-display block text-sm">Architect Live</span>
                  <div className="flex items-center gap-2">
                    <div className="h-1 w-24 bg-white/10 rounded-full overflow-hidden">
                      <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: `${getProgress()}%` }}
                        className="h-full bg-primary"
                      />
                    </div>
                    <span className="text-[8px] font-bold text-primary uppercase tracking-tighter">{getProgress()}% Venture Integrity</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div 
                  className="flex items-center gap-2 px-3 py-1 bg-white/5 rounded-full border border-white/10 group cursor-pointer transition-colors hover:bg-white/10" 
                  onClick={() => selectedProject && toggleAutonomy(selectedProject.id)}
                  title="Enable Persistent Autonomy: Agents will continue advancing the venture even when you are offline."
                >
                  <div className={cn("w-2 h-2 rounded-full transition-all shadow-[0_0_8px]", isAutonomous ? "bg-green-500 shadow-green-500" : "bg-muted shadow-transparent")} />
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground group-hover:text-foreground">Full Autonomy</span>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setIsChatOpen(false)} className="rounded-full hover:bg-white/5">
                  <ChevronRight size={20} className="rotate-90" />
                </Button>
              </div>
            </div>

            {/* Message History */}
            <div className="flex-1 min-h-0 overflow-y-auto p-6 custom-scrollbar">
              <div className="space-y-6">
                {chatMessages.length === 0 && (
                  <div className="text-center py-8 space-y-4">
                    <Compass className="mx-auto text-primary/20 animate-spin-slow" size={48} />
                    <div className="space-y-1">
                      <p className="text-sm font-bold">Awaiting Instructions</p>
                      {isAutonomous ? (
                        <p className="text-xs text-green-500 animate-pulse">Autonomous Systems Engaged. Identifying next operational directive...</p>
                      ) : (
                        <p className="text-xs text-muted-foreground">I am ready to architect your next phase. What should we focus on?</p>
                      )}
                    </div>
                  </div>
                )}
                {chatMessages.map((msg, i) => {
                  const action = parseAction(msg.text);
                  const displayMessage = cleanText(msg.text);

                  if (!displayMessage && !action) return null;

                  return (
                    <div key={i} className="space-y-3">
                      {displayMessage && (
                        <div className={cn(
                          "flex gap-3",
                          msg.role === 'user' ? "flex-row-reverse" : ""
                        )}>
                          <div className={cn(
                            "w-6 h-6 rounded-full flex items-center justify-center shrink-0 border",
                            msg.role === 'user' ? "bg-primary border-primary" : "bg-secondary border-white/10"
                          )}>
                            <span className="text-[10px] font-bold">{msg.role === 'user' ? 'F' : 'A'}</span>
                          </div>
                          <div className={cn(
                            "p-4 rounded-2xl text-xs leading-relaxed max-w-[80%]",
                            msg.role === 'user' ? "bg-primary text-primary-foreground font-medium" : "bg-white/5 border border-white/10 text-foreground"
                          )}>
                            {displayMessage}
                          </div>
                        </div>
                      )}
                      
                      {msg.role === 'model' && action && (
                        <motion.div 
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          className="ml-9 bg-primary/10 border border-primary/20 p-4 rounded-2xl relative group overflow-hidden"
                        >
                          <div className="absolute inset-0 bg-gradient-to-br from-primary/5 to-transparent pointer-events-none" />
                          <div className="relative z-10">
                            <div className="flex items-center gap-2 mb-2">
                              <Sparkles size={14} className={cn("text-primary", isAutonomous ? "animate-spin-slow" : "animate-pulse")} />
                              <span className="text-[10px] font-bold uppercase tracking-widest text-primary">
                                {isAutonomous ? 'Autonomous Strategy Executed' : 'Architectural Strategy Proposed'}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground mb-4">
                              {action.type === 'UPDATE_MISSION' && `Requesting update to primary vision statement.`}
                              {action.type === 'GENERATE_ROADMAP' && `Generating specialized operational milestones.`}
                              {action.type === 'REFRESH_BRANDING' && `Synthesizing brand identity alignment.`}
                              {action.type === 'CREATE_AGENT' && `Spawning specialized unit: ${action.data.name} (${action.data.role})`}
                              {action.type === 'UPDATE_AGENT_STATUS' && `Re-tasking agent: ${action.data.currentTask}`}
                              {action.type === 'COMPLETE_TASK' && `Operational milestone achievement: Initiating state update.`}
                              {action.type === 'ADD_LOG' && `System intelligence log emitted.`}
                            </p>
                            {!isAutonomous && (
                              <Button 
                                className="w-full text-[10px] h-9 bg-primary hover:bg-primary/80 transition-all font-bold rounded-xl"
                                onClick={() => executeAction(action)}
                              >
                                Execute Strategy
                              </Button>
                            )}
                            {isAutonomous && (
                              <div className="w-full text-[10px] h-9 bg-green-500/20 border border-green-500/30 text-green-500 flex items-center justify-center font-bold rounded-xl gap-2">
                                <Wand2 size={12} className="animate-pulse" /> Strategy Processed
                              </div>
                            )}
                          </div>
                        </motion.div>
                      )}
                    </div>
                  );
                })}
                {isChatLoading && (
                  <div className="flex gap-3 animate-pulse">
                    <div className="w-6 h-6 rounded-full bg-secondary flex items-center justify-center shrink-0 border border-white/10">
                      <Zap size={10} className="text-primary" />
                    </div>
                    <div className="bg-white/5 border border-white/10 p-3 rounded-2xl h-10 w-32" />
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {/* Input Bar */}
            <div className="p-4 bg-black/20 border-t border-white/10">
              <div className="flex gap-3 bg-white/5 p-1 rounded-2xl border border-white/10 focus-within:border-primary/50 transition-colors">
                <Input 
                  placeholder="Collaborate with Architect..." 
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                  className="bg-transparent border-none focus-visible:ring-0 text-xs h-10 placeholder:text-muted-foreground/50"
                  disabled={isChatLoading}
                />
                <Button 
                  disabled={isChatLoading || !chatInput.trim()}
                  onClick={handleSendMessage} 
                  className={cn(
                    "rounded-xl h-10 w-10 shrink-0 transition-all",
                    chatInput.trim() ? "bg-primary text-primary-foreground" : "bg-white/10 text-muted-foreground"
                  )}
                >
                  {isChatLoading ? <LoadingIndicator icon={Zap} size={18} /> : <Zap size={18} />}
                </Button>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div 
            key="collapsed"
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className="flex items-center justify-center"
          >
            <div 
              onClick={() => setIsChatOpen(true)}
              className="glass p-1 pl-4 flex items-center gap-4 cursor-pointer hover:bg-white/10 transition-all group border border-white/10 rounded-full pr-1 shadow-xl"
            >
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-primary animate-pulse shadow-[0_0_8px_rgba(0,102,255,0.8)]" />
                <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground group-hover:text-primary transition-colors">Architect Link Active</span>
              </div>
              <div className="flex -space-x-2">
                 <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-primary-foreground border-2 border-background z-10 transition-transform group-hover:-translate-y-1">
                   <Bot size={16} />
                 </div>
                 <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center text-muted-foreground border-2 border-background group-hover:-translate-y-1 transition-transform delay-75">
                   <Zap size={14} />
                 </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
