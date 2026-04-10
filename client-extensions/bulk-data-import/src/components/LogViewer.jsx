import React, { useRef, useEffect } from 'react';

const LogViewer = ({ logs }) => {
    const scrollRef = useRef(null);

    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
    }, [logs]);

    const getLogStyle = (log) => {
        if (log.toLowerCase().includes('error') || log.toLowerCase().includes('failed') || log.toLowerCase().includes('critical')) {
            return 'text-red-600 font-bold';
        }
        if (log.toLowerCase().includes('success') || log.toLowerCase().includes('created') || log.toLowerCase().includes('complete')) {
            return 'text-emerald-600 font-medium';
        }
        if (log.toLowerCase().includes('warning') || log.toLowerCase().includes('skipping')) {
            return 'text-amber-600';
        }
        if (log.includes('--- Phase')) {
            return 'text-blue-700 font-black border-b border-blue-100 mt-4 mb-1 pb-1 uppercase tracking-tighter';
        }
        return 'text-slate-500';
    };

    return (
        <div
            ref={scrollRef}
            className="bg-slate-900 rounded-xl p-6 h-80 overflow-y-auto font-mono text-xs leading-relaxed shadow-inner border border-slate-800"
        >
            {logs.length === 0 ? (
                <div className="text-slate-600 italic animate-pulse">Waiting for process signals...</div>
            ) : (
                logs.map((log, i) => (
                    <div key={i} className={`py-1 border-b border-slate-800/50 last:border-0 ${getLogStyle(log)}`}>
                        <span className="opacity-30 mr-2">[{i + 1}]</span>
                        {log}
                    </div>
                ))
            )}
        </div>
    );
};

export default LogViewer;
