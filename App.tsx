
import React, { useState, useRef, useEffect } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { SYSTEM_INSTRUCTION, MODEL_NAME, LIVE_MODEL_NAME, BINANCE_API_BASE, POPULAR_SYMBOLS, TIMEFRAMES } from './constants';
import { Message } from './types';

// Audio Utility Functions
function encode(bytes: Uint8Array) {
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function decode(base64: string) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number,
  numChannels: number,
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

const App: React.FC = () => {
  const [messages, setMessages] = useState<Message[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [streamMode, setStreamMode] = useState<'none' | 'screen' | 'camera'>('none');
  const [isLive, setIsLive] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [error, setError] = useState<{title: string, message: string} | null>(null);
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  
  // Live API refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const outAudioContextRef = useRef<AudioContext | null>(null);
  const liveSessionRef = useRef<any>(null);
  const nextStartTimeRef = useRef(0);
  const sourcesRef = useRef(new Set<AudioBufferSourceNode>());

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isAnalyzing]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      stopLive();
    };
  }, []);

  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

  // --- Binance API Fetch (Multi-Timeframe) ---
  const analyzeMarket = async (symbol: string) => {
    setIsAnalyzing(true);
    setError(null);
    setMessages(prev => [...prev, { role: 'user', text: `Mwen vle yon analiz pwofon pou ${symbol} sou plizyè tanfrèm (4h, 1h, 15m, 5m).` }]);
    
    try {
      // Fetch data for all timeframes in parallel
      const fetchPromises = TIMEFRAMES.map(tf => 
        fetch(`${BINANCE_API_BASE}/api/v3/klines?symbol=${symbol}&interval=${tf}&limit=1000`)
          .then(res => {
            if (!res.ok) throw new Error(`Erè nan tanfrèm ${tf}`);
            return res.json().then(data => ({ timeframe: tf, data }));
          })
      );

      const allData = await Promise.all(fetchPromises);
      
      // Structure the data efficiently for the prompt
      const payload = allData.reduce((acc: any, item: any) => {
        acc[item.timeframe] = item.data.map((d: any) => ({
          t: d[0], // open time
          o: d[1], // open
          h: d[2], // high
          l: d[3], // low
          c: d[4], // close
          v: d[5]  // volume
        }));
        return acc;
      }, {});

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: [
          {
            role: 'user',
            parts: [
              { text: `Men done OHLC pou ${symbol} pou 1000 bouji sou 4 tanfrèm diferan (4h, 1h, 15m, 5m). Tanpri fè yon analiz pwofon, idantifye zòn ki enpòtan pou veye (Support, Resistance, Order Blocks), epi esplike kisa k ap pase nan mache a an kreyòl:\n\n${JSON.stringify(payload)}` }
            ]
          }
        ],
        config: { systemInstruction: SYSTEM_INSTRUCTION, temperature: 0.7 }
      });

      const text = response.text || "Mwen pa t kapab jenere yon analiz pou moman sa a.";
      setMessages(prev => [...prev, { role: 'model', text }]);
    } catch (err: any) {
      console.error(err);
      setError({ title: "Erè Done", message: "Nou pa t ka jwenn tout done yo nan Binance. Tcheke si koneksyon ou stab." });
    } finally {
      setIsAnalyzing(false);
    }
  };

  // --- Image Analysis ---
  const analyzeImage = async (base64Data: string, mimeType: string) => {
    setIsAnalyzing(true);
    setError(null);
    try {
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { data: base64Data, mimeType } },
              { text: "Tanpri analize grafik sa a. Idantifye tandans yo, modèl teknik yo, epi bay yon esplikasyon edikatif an kreyòl." }
            ]
          }
        ],
        config: { systemInstruction: SYSTEM_INSTRUCTION, temperature: 0.7 }
      });
      const text = response.text || "Mwen pa t kapab jenere yon analiz pou moman sa a.";
      setMessages(prev => [...prev, { role: 'model', text }]);
    } catch (err: any) {
      setError({ title: "Erè Analiz", message: "Gen yon pwoblèm pandan analiz la. Tanpri re-eseye." });
    } finally {
      setIsAnalyzing(false);
    }
  };

  // --- Text Chat ---
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim() || isAnalyzing) return;

    const userMsg = chatInput;
    setChatInput('');
    setMessages(prev => [...prev, { role: 'user', text: userMsg }]);
    setIsAnalyzing(true);

    try {
      const chat = ai.chats.create({
        model: MODEL_NAME,
        config: { systemInstruction: SYSTEM_INSTRUCTION }
      });
      const response = await chat.sendMessage({ message: userMsg });
      setMessages(prev => [...prev, { role: 'model', text: response.text || "Mwen pa ka reponn kounye a." }]);
    } catch (err) {
      setError({ title: "Erè Chat", message: "Mwen pa t ka voye mesaj ou a." });
    } finally {
      setIsAnalyzing(false);
    }
  };

  // --- Live Voice ---
  const toggleLiveMode = async () => {
    if (isLive) {
      stopLive();
      return;
    }

    setIsLive(true);
    setError(null);
    
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 16000});
      outAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({sampleRate: 24000});
      
      const sessionPromise = ai.live.connect({
        model: LIVE_MODEL_NAME,
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: SYSTEM_INSTRUCTION + "\nYou are in a live voice conversation. Keep responses brief and helpful.",
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } } }
        },
        callbacks: {
          onopen: () => {
            if (!audioContextRef.current) return;
            const source = audioContextRef.current.createMediaStreamSource(stream);
            const scriptProcessor = audioContextRef.current.createScriptProcessor(4096, 1, 1);
            scriptProcessor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const int16 = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) int16[i] = inputData[i] * 32768;
              sessionPromise.then(session => {
                if (isLive) {
                  session.sendRealtimeInput({ media: { data: encode(new Uint8Array(int16.buffer)), mimeType: 'audio/pcm;rate=16000' } });
                }
              });
            };
            source.connect(scriptProcessor);
            scriptProcessor.connect(audioContextRef.current.destination);
            setMessages(prev => [...prev, { role: 'model', text: "🔴 Mòd Vokal Aktive. Ou ka pale avè m kounye a." }]);
          },
          onmessage: async (message) => {
            const audioData = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (audioData && outAudioContextRef.current) {
              const ctx = outAudioContextRef.current;
              if (ctx.state === 'closed') return;
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, ctx.currentTime);
              const buffer = await decodeAudioData(decode(audioData), ctx, 24000, 1);
              const source = ctx.createBufferSource();
              source.buffer = buffer;
              source.connect(ctx.destination);
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
              sourcesRef.current.add(source);
              source.onended = () => sourcesRef.current.delete(source);
            }
            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
            }
          },
          onerror: (e) => { console.error(e); stopLive(); },
          onclose: () => stopLive()
        }
      });
      liveSessionRef.current = await sessionPromise;
    } catch (err) {
      console.error(err);
      setError({ title: "Erè Vokal", message: "Pa ka aktive mikwo a. Tcheke pèmisyon ou yo." });
      stopLive();
    }
  };

  const stopLive = () => {
    setIsLive(false);
    
    if (liveSessionRef.current) {
      try { liveSessionRef.current.close(); } catch(e) {}
      liveSessionRef.current = null;
    }
    
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      try { audioContextRef.current.close(); } catch(e) {}
      audioContextRef.current = null;
    }
    
    if (outAudioContextRef.current && outAudioContextRef.current.state !== 'closed') {
      try { outAudioContextRef.current.close(); } catch(e) {}
      outAudioContextRef.current = null;
    }
    
    sourcesRef.current.forEach(s => {
      try { s.stop(); } catch(e) {}
    });
    sourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  };

  // --- Handlers ---
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) {
      setError({ title: "Fichiye Pa Valab", message: "Tanpri chwazi yon imaj (JPEG, PNG, etc.)." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = (reader.result as string).split(',')[1];
      setMessages(prev => [...prev, { role: 'user', text: "Mwen voye yon imaj grafik pou analiz.", image: reader.result as string }]);
      analyzeImage(base64, file.type);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const startScreenShare = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      if (videoRef.current) { videoRef.current.srcObject = stream; setStreamMode('screen'); }
      stream.getVideoTracks()[0].onended = () => stopStream();
    } catch (err) { setError({ title: "Erè Ekran", message: "Pa ka kòmanse pataje ekran." }); }
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (videoRef.current) { videoRef.current.srcObject = stream; setStreamMode('camera'); }
    } catch (err) { setError({ title: "Erè Kamera", message: "Pa ka louvri kamera." }); }
  };

  const stopStream = () => {
    const stream = videoRef.current?.srcObject as MediaStream;
    stream?.getTracks().forEach(t => t.stop());
    setStreamMode('none');
  };

  const captureAndAnalyze = () => {
    if (!videoRef.current || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    canvasRef.current.width = videoRef.current.videoWidth;
    canvasRef.current.height = videoRef.current.videoHeight;
    ctx?.drawImage(videoRef.current, 0, 0);
    const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.85);
    setMessages(prev => [...prev, { role: 'user', text: "Analize sa m ap montre la...", image: dataUrl }]);
    analyzeImage(dataUrl.split(',')[1], 'image/jpeg');
  };

  return (
    <div className="flex flex-col h-screen bg-slate-900 text-slate-100 overflow-hidden font-sans">
      {/* Header */}
      <header className="flex items-center justify-between px-4 py-3 bg-slate-800 border-b border-slate-700 shadow-xl z-30">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-600 rounded-lg shadow-lg">
            <i className="fas fa-chart-line text-lg"></i>
          </div>
          <div className="hidden sm:block">
            <h1 className="text-md font-bold leading-none">Chart Guide <span className="text-indigo-400">AI</span></h1>
            <p className="text-[9px] text-slate-400 uppercase tracking-widest mt-1">Trading Lab</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          {streamMode !== 'none' ? (
            <button onClick={stopStream} className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 rounded-lg font-bold text-[10px] transition-all flex items-center gap-2">
              <i className="fas fa-stop"></i> STOP
            </button>
          ) : (
            <div className="flex gap-1.5">
              <button onClick={startScreenShare} className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 rounded-lg font-bold text-[10px] flex items-center gap-2 transition-all">
                <i className="fas fa-desktop"></i> <span className="hidden md:inline">EKRAN</span>
              </button>
              <button onClick={startCamera} className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 rounded-lg font-bold text-[10px] flex items-center gap-2 transition-all">
                <i className="fas fa-camera"></i> <span className="hidden md:inline">KAMERA</span>
              </button>
            </div>
          )}
          
          <button 
            onClick={toggleLiveMode} 
            className={`px-3 py-1.5 rounded-lg font-bold text-[10px] flex items-center gap-2 transition-all border ${isLive ? 'bg-rose-600 border-rose-400 animate-pulse' : 'bg-slate-700 border-slate-600 hover:bg-slate-600'}`}
          >
            <i className={`fas ${isLive ? 'fa-microphone' : 'fa-microphone-slash'}`}></i>
            {isLive ? 'VOKAL LIVE' : 'PALÈ VOKAL'}
          </button>

          <button onClick={() => fileInputRef.current?.click()} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg font-bold text-[10px] flex items-center gap-2 transition-all">
            <i className="fas fa-upload"></i> <span className="hidden md:inline">UPLOAD</span>
          </button>
          <input type="file" ref={fileInputRef} onChange={handleFileUpload} accept="image/*" className="hidden" />
        </div>
      </header>

      <main className="flex flex-1 flex-col md:flex-row overflow-hidden">
        {/* Main Viewport */}
        <div className="flex-1 flex flex-col bg-slate-900 relative overflow-y-auto p-4 md:p-6 custom-scrollbar">
          {streamMode !== 'none' ? (
            <div className="w-full h-full flex flex-col gap-4">
              <div className="relative flex-1 bg-black rounded-2xl overflow-hidden shadow-2xl border border-slate-700">
                <video ref={videoRef} autoPlay playsInline className="w-full h-full object-contain" />
              </div>
              <button onClick={captureAndAnalyze} disabled={isAnalyzing} className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 rounded-xl font-black shadow-xl flex items-center justify-center gap-3 transition-all active:scale-95 disabled:opacity-50">
                {isAnalyzing ? <><i className="fas fa-circle-notch fa-spin"></i> ANALIZE...</> : <><i className="fas fa-bolt text-yellow-400"></i> ANALIZE KOUNYE A</>}
              </button>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-4xl mx-auto py-10">
              <div className="w-24 h-24 bg-slate-800 rounded-3xl flex items-center justify-center text-indigo-500 text-4xl shadow-2xl border border-slate-700 mb-6">
                <i className="fas fa-chart-pie"></i>
              </div>
              <h2 className="text-3xl font-black mb-4">Analize Grafik ou ak AI</h2>
              <p className="text-slate-400 text-lg mb-8">Chwazi yon mache sou Binance. AI la pral analize 1000 bouji sou 4 tanfrèm (4h, 1h, 15m, 5m) pou ba w pi bon zòn yo.</p>
              
              {/* Binance Market Selector */}
              <div className="w-full mb-12">
                 <h3 className="text-xs font-black uppercase tracking-widest text-indigo-400 mb-6 flex items-center justify-center gap-2">
                    <i className="fas fa-globe"></i> ANALIZ MACHE BINANCE (LIVE DEEP DATA)
                 </h3>
                 <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 w-full">
                   {POPULAR_SYMBOLS.map(symbol => (
                     <button 
                        key={symbol.id} 
                        onClick={() => analyzeMarket(symbol.id)}
                        disabled={isAnalyzing}
                        className="flex flex-col items-center gap-3 p-4 bg-slate-800 hover:bg-indigo-900/40 rounded-2xl border border-slate-700 transition-all hover:-translate-y-1 active:scale-95 group disabled:opacity-50"
                     >
                        <div className="w-10 h-10 bg-slate-700 group-hover:bg-indigo-600 rounded-xl flex items-center justify-center text-xl transition-colors">
                          <i className={`fab ${symbol.icon} text-indigo-400 group-hover:text-white`}></i>
                        </div>
                        <span className="text-xs font-black">{symbol.name}</span>
                        <span className="text-[9px] text-slate-500 font-bold">{symbol.id}</span>
                     </button>
                   ))}
                 </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                <button onClick={startScreenShare} className="p-6 bg-slate-800 hover:bg-slate-700 rounded-2xl border border-slate-700 text-left transition-all group">
                   <i className="fas fa-desktop text-2xl text-indigo-400 mb-4 group-hover:scale-110 transition-transform"></i>
                   <h3 className="font-bold mb-1">Pataje Ekran</h3>
                   <p className="text-xs text-slate-500">Montre m grafik ou an tan reyèl.</p>
                </button>
                <button onClick={() => fileInputRef.current?.click()} className="p-6 bg-slate-800 hover:bg-slate-700 rounded-2xl border border-slate-700 text-left transition-all group">
                   <i className="fas fa-upload text-2xl text-emerald-400 mb-4 group-hover:scale-110 transition-transform"></i>
                   <h3 className="font-bold mb-1">Telechaje Imaj</h3>
                   <p className="text-xs text-slate-500">Voye yon "Screenshot" pou m analize.</p>
                </button>
              </div>
            </div>
          )}
          <canvas ref={canvasRef} className="hidden" />
        </div>

        {/* Chat / Analysis Sidebar */}
        <div className="w-full md:w-[450px] bg-slate-800/50 backdrop-blur-xl border-l border-slate-700 flex flex-col shadow-2xl">
          <div className="p-4 border-b border-slate-700 flex items-center justify-between bg-slate-800/80">
            <h3 className="font-black text-xs tracking-widest flex items-center gap-2">
              <i className="fas fa-microscope text-indigo-400"></i> ANALIZ & CHAT
            </h3>
            {isLive && <span className="text-[10px] bg-rose-600/20 text-rose-500 px-2 py-0.5 rounded-full font-bold animate-pulse">VOKAL LIVE</span>}
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-6 custom-scrollbar">
            {messages.length === 0 && !isAnalyzing && (
              <div className="h-full flex flex-col items-center justify-center opacity-20 text-center px-10">
                <i className="fas fa-comments text-5xl mb-4"></i>
                <p className="text-sm italic">Istorik konvèsasyon an pral parèt isit la...</p>
              </div>
            )}

            {messages.map((msg, idx) => (
              <div key={idx} className={`animate-in fade-in slide-in-from-bottom-2 duration-300 ${msg.role === 'user' ? 'ml-4' : 'mr-4'}`}>
                <div className={`flex items-center gap-2 mb-2 text-[9px] font-black tracking-widest ${msg.role === 'user' ? 'justify-end text-slate-500' : 'text-indigo-400'}`}>
                   {msg.role === 'user' ? 'OU' : 'AI EXPERT'}
                   <span className={`w-1 h-1 rounded-full ${msg.role === 'user' ? 'bg-slate-500' : 'bg-indigo-400'}`}></span>
                </div>
                
                {msg.image && (
                  <div className="mb-2 rounded-xl overflow-hidden border border-slate-700 bg-black shadow-lg max-w-[200px] ml-auto">
                    <img src={msg.image} alt="Input" className="w-full grayscale-[30%]" />
                  </div>
                )}
                
                <div className={`p-4 rounded-2xl text-sm leading-relaxed shadow-lg border ${msg.role === 'user' ? 'bg-indigo-600/10 border-indigo-500/20 text-slate-200 ml-auto' : 'bg-slate-800 border-slate-700 text-slate-300'}`}>
                  {msg.text.split('\n').map((l, i) => <p key={i} className={l.includes('⚠️') ? 'mt-4 pt-2 border-t border-slate-700 text-xs text-rose-400 font-bold' : 'mb-2'}>{l}</p>)}
                </div>
              </div>
            ))}

            {isAnalyzing && (
              <div className="flex flex-col gap-2 animate-pulse">
                <div className="h-4 w-24 bg-slate-700 rounded mb-2"></div>
                <div className="p-5 bg-slate-800/50 rounded-2xl border border-slate-700 border-dashed flex flex-col items-center justify-center gap-3">
                   <div className="flex gap-1">
                      {[0, 1, 2].map(i => <div key={i} className="w-1.5 h-1.5 bg-indigo-500 rounded-full animate-bounce" style={{animationDelay: `${i*150}ms`}}></div>)}
                   </div>
                   <span className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">M ap trete 4000 bouji...</span>
                </div>
              </div>
            )}
          </div>

          {/* Chat Input */}
          <div className="p-4 bg-slate-800 border-t border-slate-700">
            <form onSubmit={handleSendMessage} className="relative group">
              <input 
                type="text" 
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Poze yon kesyon sou grafik la..."
                className="w-full bg-slate-900 border border-slate-700 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 rounded-xl py-3 pl-4 pr-12 text-sm transition-all outline-none"
              />
              <button 
                type="submit" 
                disabled={!chatInput.trim() || isAnalyzing}
                className="absolute right-2 top-2 p-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-30 rounded-lg text-white transition-all active:scale-90"
              >
                <i className="fas fa-paper-plane"></i>
              </button>
            </form>
            <p className="text-[8px] text-slate-500 mt-2 text-center uppercase font-bold tracking-tighter">
              Ou ka poze kesyon sou tandans, modèl, oswa sikoloji mache a.
            </p>
          </div>
        </div>
      </main>

      {/* Safety Banner */}
      <footer className="bg-rose-950/20 border-t border-slate-800 px-4 py-2 flex flex-col sm:flex-row justify-between items-center gap-2 shrink-0 z-40">
        <div className="flex items-center gap-3 text-[9px] font-bold text-slate-500 uppercase tracking-tighter">
          <span className="flex items-center gap-1"><i className="fas fa-shield-check text-indigo-500"></i> AI LAB</span>
          <span className="w-px h-2 bg-slate-700"></span>
          <span className="flex items-center gap-1"><i className="fas fa-clock text-slate-600"></i> REAL-TIME</span>
        </div>
        <div className="text-[9px] font-black text-rose-500/80 animate-pulse text-center">
          ⚠️ PA GEN KONSÈY FINANSYE • TRADING GEN GWO RISK • POU EDIKASYON SÈLMAN
        </div>
      </footer>

      {error && (
        <div className="fixed bottom-16 right-6 left-6 md:left-auto md:w-[350px] bg-slate-800 border-l-4 border-rose-500 p-4 rounded-r-xl shadow-2xl z-50 animate-in slide-in-from-bottom-4">
          <div className="flex items-start gap-4">
            <div className="bg-rose-500/20 p-2 rounded-lg text-rose-500"><i className="fas fa-exclamation-circle"></i></div>
            <div className="flex-1">
              <p className="text-xs font-black uppercase text-rose-500 mb-1">{error.title}</p>
              <p className="text-xs text-slate-300">{error.message}</p>
            </div>
            <button onClick={() => setError(null)} className="text-slate-500 hover:text-white"><i className="fas fa-times"></i></button>
          </div>
        </div>
      )}

      <style>{`
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #334155; border-radius: 10px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #475569; }
      `}</style>
    </div>
  );
};

export default App;
