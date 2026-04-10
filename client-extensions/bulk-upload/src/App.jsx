import { useState, useRef } from 'react';
import { UploadCloud, CheckCircle, AlertCircle, FileSpreadsheet, Loader2 } from 'lucide-react';
import { parseFile } from './utils/fileParser';
import { runOrchestration } from './utils/workflowOrchestrator';

function App() {
  const [file, setFile] = useState(null);
  const [parsedData, setParsedData] = useState([]);

  const [status, setStatus] = useState('IDLE'); // IDLE, PARSING, RUNNING, SUCCESS, ERROR
  const [progressStage, setProgressStage] = useState('');
  const [progressMessage, setProgressMessage] = useState('');
  const [stats, setStats] = useState(null);

  const fileInputRef = useRef(null);

  const handleFileChange = async (e) => {
    const selectedFile = e.target.files[0];
    if (!selectedFile) return;

    setFile(selectedFile);
    setStatus('PARSING');
    setProgressMessage('Parsing file contents...');

    try {
      const data = await parseFile(selectedFile);
      setParsedData(data);
      setStatus('IDLE');
      setProgressMessage(`Successfully parsed ${data.length} rows.`);
    } catch (err) {
      console.error(err);
      setStatus('ERROR');
      setProgressMessage(`Failed to parse file: ${err.message}`);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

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
    if (parsedData.length === 0) return;

    setStatus('RUNNING');
    setStats(null);
    try {
      await runOrchestration({
        data: parsedData,
        targetObjectName: 'userdatas',
        onStageChange: ({ stage, message, stats: newStats, errors }) => {
          setProgressStage(stage);
          setProgressMessage(message);
          if (newStats) setStats(newStats);
        },
        onObjectEntryProgress: (progressObj) => {
          // Can be refined with more granular updates based on executionState
        }
      });
      setStatus('SUCCESS');
    } catch (err) {
      console.error(err);
      setStatus('ERROR');
      setProgressMessage(err.message || 'An unknown error occurred during orchestration.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-8 flex justify-center items-start">
      <div className="max-w-4xl w-full bg-white rounded-2xl shadow-xl overflow-hidden">

        {/* Header */}
        <div className="bg-blue-600 p-6 text-white">
          <h1 className="text-2xl font-bold flex items-center gap-3">
            <UploadCloud className="w-8 h-8" />
            Liferay Bulk Upload Wizard
          </h1>
          <p className="mt-2 text-blue-100">
            Import users, roles, and object entries natively using Liferay Headless Batch APIs.
          </p>
        </div>

        <div className="p-8 space-y-8">

          {/* File Upload Area */}
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-800"> Select File</h2>
            <div
              className={`border-2 border-dashed rounded-xl p-12 flex flex-col items-center justify-center transition-all cursor-pointer hover:bg-slate-50 ${file ? 'border-blue-400 bg-blue-50' : 'border-slate-300'
                }`}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onClick={handleUploadClick}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                className="hidden"
                accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
              />
              <FileSpreadsheet className={`w-12 h-12 mb-4 ${file ? 'text-blue-500' : 'text-slate-400'}`} />
              <p className="text-slate-700 font-medium">
                {file ? file.name : 'Drag & drop a CSV or Excel file here'}
              </p>
              <p className="text-sm text-slate-500 mt-2">
                {file && parsedData.length > 0 ? `${parsedData.length} records ready` : 'or click to browse'}
              </p>
            </div>
          </div>

          {/* Action & Progress */}
          <div className="pt-4 border-t border-slate-100">
            <button
              onClick={handleStartImport}
              disabled={status === 'RUNNING' || parsedData.length === 0}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-4 rounded-xl shadow-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {status === 'RUNNING' && <Loader2 className="w-5 h-5 animate-spin" />}
              {status === 'RUNNING' ? 'Processing Import...' : 'Start Bulk Import'}
            </button>
          </div>

          {/* Status Feedback */}
          {(status === 'RUNNING' || status === 'SUCCESS' || status === 'ERROR') && (
            <div className={`p-6 rounded-xl border ${status === 'SUCCESS' ? 'bg-green-50 border-green-200' :
              status === 'ERROR' ? 'bg-red-50 border-red-200' :
                'bg-blue-50 border-blue-200'
              }`}>
              <div className="flex items-start gap-4">
                {status === 'SUCCESS' && <CheckCircle className="w-6 h-6 text-green-500 mt-0.5" />}
                {status === 'ERROR' && <AlertCircle className="w-6 h-6 text-red-500 mt-0.5" />}
                {status === 'RUNNING' && <Loader2 className="w-6 h-6 text-blue-500 animate-spin mt-0.5" />}

                <div>
                  <h3 className={`font-semibold ${status === 'SUCCESS' ? 'text-green-800' :
                    status === 'ERROR' ? 'text-red-800' :
                      'text-blue-800'
                    }`}>
                    {status === 'SUCCESS' ? 'Import Complete' :
                      status === 'ERROR' ? 'Import Failed' :
                        'Import in Progress'}
                  </h3>
                  <p className="text-slate-700 mt-1">{progressMessage}</p>

                  {status === 'RUNNING' && (
                    <div className="mt-4 flex gap-2">
                      <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-medium">
                        Stage: {progressStage}
                      </span>
                    </div>
                  )}

                  {stats && (
                    <div className="mt-4 bg-white/60 p-4 rounded-lg flex gap-6 text-sm">
                      <div><span className="text-slate-500">Roles Analyzed:</span> <span className="font-semibold">{stats.roles}</span></div>
                      <div><span className="text-slate-500">Users Analyzed:</span> <span className="font-semibold">{stats.users}</span></div>
                      <div><span className="text-slate-500">Object Entries:</span> <span className="font-semibold">{stats.objects}</span></div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

export default App;
