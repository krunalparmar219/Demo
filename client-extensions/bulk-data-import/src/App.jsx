import React, { useState } from 'react';
import BulkImportTab from './components/BulkImportTab';
import { runGeolocationWorkflow } from './utils/geolocationWorkflow';
import { runUserMappingWorkflow } from './utils/userMappingWorkflow';
import { LayoutGrid, Users, UploadCloud } from 'lucide-react';

const App = () => {
    const [activeTab, setActiveTab] = useState('geo');

    return (
        <div className="min-h-screen bg-slate-50 p-8 flex flex-col items-center">
            <div className="max-w-4xl w-full bg-white rounded-2xl shadow-xl overflow-hidden">

                {/* Blue Header */}
                <div className="bg-blue-600 p-8 text-white">
                    <h1 className="text-2xl font-bold flex items-center gap-3">
                        <UploadCloud className="w-8 h-8" />
                        Liferay Bulk Upload Wizard
                    </h1>
                    <p className="mt-2 text-blue-100">
                        Import users, roles, and object entries natively using Liferay Headless Batch APIs.
                    </p>
                </div>

                {/* Tab Navigation - Integrated into the card */}
                <div className="flex border-b border-slate-100 bg-slate-50/50">
                    <button
                        onClick={() => setActiveTab('geo')}
                        className={`flex-1 py-6 px-8 font-bold text-lg transition-all flex items-center justify-center gap-3 border-b-4 ${activeTab === 'geo'
                                ? 'border-blue-600 text-blue-600 bg-white'
                                : 'border-transparent text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                            }`}
                    >
                        <LayoutGrid size={24} />
                        Geolocation Master Data
                    </button>
                    <button
                        onClick={() => setActiveTab('user')}
                        className={`flex-1 py-6 px-8 font-bold text-lg transition-all flex items-center justify-center gap-3 border-b-4 ${activeTab === 'user'
                                ? 'border-blue-600 text-blue-600 bg-white'
                                : 'border-transparent text-slate-400 hover:text-slate-600 hover:bg-slate-100'
                            }`}
                    >
                        <Users size={24} />
                        User + Role Mapping
                    </button>
                </div>

                {/* Tab Content */}
                <div className="p-8">
                    {activeTab === 'geo' ? (
                        <BulkImportTab
                            title="Select Geolocation File"
                            onRunWorkflow={runGeolocationWorkflow}
                        />
                    ) : (
                        <BulkImportTab
                            title="Select User Mapping File"
                            onRunWorkflow={runUserMappingWorkflow}
                        />
                    )}
                </div>
            </div>
        </div>
    );
};

export default App;
