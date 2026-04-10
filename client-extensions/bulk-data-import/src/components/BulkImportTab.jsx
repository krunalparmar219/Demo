import React, { useState, useRef } from 'react';
import { parseExcel } from '../utils/excelParser';
import LogViewer from './LogViewer';
import {
    FileSpreadsheet,
    CheckCircle,
    AlertCircle,
    Loader2,
    History
} from 'lucide-react';

const BulkImportTab = ({ title, onRunWorkflow }) => {
    const [data, setData] = useState([]);
    const [logs, setLogs] = useState([]);
    const [status, setStatus] = useState('IDLE'); // IDLE, PARSING, RUNNING, SUCCESS, ERROR
    const [fileName, setFileName] = useState('');
    const [progressMessage, setProgressMessage] = useState('');
    const fileInputRef = useRef(null);

    const addLog = (msg) => {
        setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
        setProgressMessage(msg);
    };

    const handleFileChange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        setFileName(file.name);
        setStatus('PARSING');
        addLog(`Selected: ${file.name}`);

        try {
            const json = await parseExcel(file);
            setData(json);
            setStatus('IDLE');
            addLog(`Successfully parsed ${json.length} records.`);
        } catch (err) {
            setStatus('ERROR');
            addLog(`Failed to parse file: ${err.message}`);
        }
    };

    const handleDragOver = (e) => e.preventDefault();

    const handleDrop = async (e) => {
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            fileInputRef.current.files = e.dataTransfer.files;
            handleFileChange({ target: { files: e.dataTransfer.files } });
        }
    };

    const handleUploadClick = () => {
        fileInputRef.current?.click();
    };

    const handleStartImport = async () => {
        if (!data.length || status === 'RUNNING') return;

        setStatus('RUNNING');
        setLogs([]);
        addLog(`Initializing orchestration...`);

        try {
            await onRunWorkflow(data, addLog);
            setStatus('SUCCESS');
            addLog("Import synchronized successfully.");
        } catch (err) {
            setStatus('ERROR');
            addLog(`Fatal Error: ${err.message}`);
        }
    };

    return (
        <div className="space-y-8 animate-in fade-in duration-500">
            {/* File Upload Area */}
            <div className="space-y-4">
                <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
                <div
                    className={`border-2 border-dashed rounded-xl p-12 flex flex-col items-center justify-center transition-all cursor-pointer hover:bg-slate-50 ${fileName ? 'border-blue-400 bg-blue-50' : 'border-slate-300'
                        }`}
                    onDragOver={handleDragOver}
                    onDrop={handleDrop}
                    onClick={handleUploadClick}
                >
                    <input
                        type="file"
                        ref={fileInputRef}
                        className="hidden"
                        accept=".xlsx, .xls, .csv"
                        onChange={handleFileChange}
                        onClick={(e) => e.stopPropagation()}
                    />
                    <FileSpreadsheet className={`w-12 h-12 mb-4 ${fileName ? 'text-blue-500' : 'text-slate-400'}`} />
                    <p className="text-slate-700 font-medium">
                        {fileName || 'Drag & drop a CSV or Excel file here'}
                    </p>
                    <p className="text-sm text-slate-500 mt-2">
                        {data.length > 0 ? `${data.length} records ready` : 'or click to browse'}
                    </p>
                </div>
            </div>

            {/* Action Button */}
            <div className="pt-4 border-t border-slate-100">
                <button
                    onClick={handleStartImport}
                    disabled={status === 'RUNNING' || data.length === 0}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-4 rounded-xl shadow-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                    {status === 'RUNNING' && <Loader2 className="w-5 h-5 animate-spin" />}
                    {status === 'RUNNING' ? 'Processing Import...' : 'Start Bulk Import'}
                </button>
            </div>

            {/* Status & Logs */}
            {(status === 'RUNNING' || status === 'SUCCESS' || status === 'ERROR') && (
                <div className={`p-6 rounded-xl border animate-in slide-in-from-top-4 ${status === 'SUCCESS' ? 'bg-green-50 border-green-200' :
                        status === 'ERROR' ? 'bg-red-50 border-red-200' :
                            'bg-blue-50 border-blue-200'
                    }`}>
                    <div className="flex items-start gap-4">
                        {status === 'SUCCESS' && <CheckCircle className="w-6 h-6 text-green-500 mt-0.5" />}
                        {status === 'ERROR' && <AlertCircle className="w-6 h-6 text-red-500 mt-0.5" />}
                        {status === 'RUNNING' && <Loader2 className="w-6 h-6 text-blue-500 animate-spin mt-0.5" />}

                        <div className="w-full">
                            <h3 className={`font-semibold ${status === 'SUCCESS' ? 'text-green-800' :
                                    status === 'ERROR' ? 'text-red-800' :
                                        'text-blue-800'
                                }`}>
                                {status === 'SUCCESS' ? 'Import Complete' :
                                    status === 'ERROR' ? 'Import Failed' :
                                        'Import in Progress'}
                            </h3>
                            <p className="text-slate-700 mt-1 mb-4">{progressMessage}</p>

                            <div className="border-t border-slate-200/50 pt-4">
                                <div className="flex items-center gap-2 text-slate-500 mb-2">
                                    <History size={14} />
                                    <span className="text-xs font-bold uppercase tracking-wider">Debug Timeline</span>
                                </div>
                                <LogViewer logs={logs} />
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default BulkImportTab;
