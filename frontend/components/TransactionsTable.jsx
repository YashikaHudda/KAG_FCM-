import React, { useEffect, useMemo, useState } from "react";

const API_BASE_URL =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL) ||
  "http://localhost:5001";

function TransactionsTable() {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [agentMode, setAgentMode] = useState("prompt");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentSummary, setAgentSummary] = useState(false);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [agentReport, setAgentReport] = useState("");
  const [agentModel, setAgentModel] = useState("");
  const [agentFallbackUsed, setAgentFallbackUsed] = useState(false);
  const [agentFallbackReason, setAgentFallbackReason] = useState("");
  const [agentOpen, setAgentOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [countryFilter, setCountryFilter] = useState("all");
  const [riskFilter, setRiskFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [sortConfig, setSortConfig] = useState({
    key: "date",
    direction: "desc",
  });

  useEffect(() => {
    const controller = new AbortController();

    async function loadTransactions() {
      try {
        setLoading(true);
        const response = await fetch(`${API_BASE_URL}/api/transactions`, {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Request failed with status ${response.status}`);
        }

        const data = await response.json();
        setTransactions(Array.isArray(data) ? data : []);
        setError("");
      } catch (err) {
        if (err.name === "AbortError") {
          return;
        }
        console.error(err);
        setError("Unable to load transactions right now.");
      } finally {
        setLoading(false);
      }
    }

    loadTransactions();

    return () => controller.abort();
  }, []);

  const metrics = useMemo(() => {
    const totalTransactions = transactions.length;
    const flaggedTransactions = transactions.filter((tx) => tx.flagged).length;
    const compliantTransactions = totalTransactions - flaggedTransactions;
    const totalAmount = transactions.reduce(
      (sum, tx) => sum + Number(tx.amount || 0),
      0
    );
    const suspiciousTransactions = transactions.filter(
      (tx) => tx.is_suspicious || tx.sanctions_hit
    ).length;
    const averageRiskScore =
      totalTransactions === 0
        ? 0
        : transactions.reduce(
            (sum, tx) => sum + Number(tx.risk_score || 0),
            0
          ) / totalTransactions;

    return {
      totalTransactions,
      flaggedTransactions,
      compliantTransactions,
      suspiciousTransactions,
      totalAmount,
      averageRiskScore,
    };
  }, [transactions]);

  const countries = useMemo(() => {
    const values = transactions.flatMap((tx) => [
      tx.sender_country,
      tx.receiver_country || tx.country,
    ]);
    return [...new Set(values.filter(Boolean))].sort();
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const normalizedSearch = searchTerm.trim().toLowerCase();

    return transactions.filter((tx) => {
      const destinationCountry = tx.receiver_country || tx.country;
      const corridor = [tx.sender_country, destinationCountry]
        .filter(Boolean)
        .join(" -> ");

      const statusMatches =
        statusFilter === "all" ||
        (statusFilter === "flagged" && tx.flagged) ||
        (statusFilter === "compliant" && !tx.flagged);

      const countryMatches =
        countryFilter === "all" ||
        tx.sender_country === countryFilter ||
        destinationCountry === countryFilter;

      const riskMatches =
        riskFilter === "all" || (tx.risk_level || "None") === riskFilter;

      const textMatches =
        !normalizedSearch ||
        [
          tx.id,
          tx.sender,
          tx.receiver,
          tx.sender_country,
          destinationCountry,
          tx.purpose,
          tx.transaction_type,
          tx.channel,
          corridor,
        ]
          .filter(Boolean)
          .some((value) =>
            String(value).toLowerCase().includes(normalizedSearch)
          );

      return statusMatches && countryMatches && riskMatches && textMatches;
    });
  }, [transactions, searchTerm, statusFilter, countryFilter, riskFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, countryFilter, riskFilter, rowsPerPage]);

  const flaggedReasons = useMemo(() => {
    const totals = {};

    transactions.forEach((tx) => {
      (tx.flag_reasons || []).forEach((reason) => {
        const rule = reason.rule || "Unknown Rule";
        totals[rule] = (totals[rule] || 0) + 1;
      });
    });

    return Object.entries(totals)
      .map(([rule, count]) => ({ rule, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
  }, [transactions]);

  const highRiskCorridors = useMemo(() => {
    const totals = {};

    transactions
      .filter((tx) => tx.flagged)
      .forEach((tx) => {
        const corridor = [tx.sender_country, tx.receiver_country || tx.country]
          .filter(Boolean)
          .join(" -> ");
        if (!corridor) {
          return;
        }
        totals[corridor] = (totals[corridor] || 0) + 1;
      });

    return Object.entries(totals)
      .map(([corridor, count]) => ({ corridor, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
  }, [transactions]);

  const topRuleHit = useMemo(
    () => flaggedReasons[0] || { rule: "No active rule", count: 0 },
    [flaggedReasons]
  );

  const topCorridor = useMemo(
    () => highRiskCorridors[0] || { corridor: "No active corridor", count: 0 },
    [highRiskCorridors]
  );

  const reviewFlowSummary = useMemo(() => {
    if (metrics.totalTransactions === 0) {
      return "Waiting for records";
    }
    return `${metrics.flaggedTransactions} flagged for review`;
  }, [metrics.flaggedTransactions, metrics.totalTransactions]);

  const chartSegments = useMemo(() => {
    const safeTotal = Math.max(metrics.totalTransactions, 1);
    const flaggedPercent =
      (metrics.flaggedTransactions / safeTotal) * 100;
    const suspiciousOnlyPercent =
      (Math.max(metrics.suspiciousTransactions - metrics.flaggedTransactions, 0) /
        safeTotal) *
      100;
    const compliantPercent = Math.max(
      100 - flaggedPercent - suspiciousOnlyPercent,
      0
    );

    return {
      style: {
        background: `conic-gradient(#ef4444 0 ${flaggedPercent}%, #f59e0b ${flaggedPercent}% ${
          flaggedPercent + suspiciousOnlyPercent
        }%, #10b981 ${flaggedPercent + suspiciousOnlyPercent}% 100%)`,
      },
      flaggedPercent,
      suspiciousOnlyPercent,
      compliantPercent,
    };
  }, [
    metrics.flaggedTransactions,
    metrics.suspiciousTransactions,
    metrics.totalTransactions,
  ]);

  const formatCurrency = (value) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 2,
    }).format(Number(value || 0));

  const formatDate = (value) => {
    if (!value) {
      return "Unknown date";
    }

    const parsedDate = new Date(value);
    if (Number.isNaN(parsedDate.getTime())) {
      return String(value);
    }

    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "2-digit",
      year: "numeric",
    }).format(parsedDate);
  };

  const formatRiskScore = (value) => Number(value || 0).toFixed(1);

  const getSortableValue = (transaction, key) => {
    const destinationCountry = transaction.receiver_country || transaction.country;

    switch (key) {
      case "id":
        return String(transaction.id || "");
      case "date":
        return new Date(transaction.date || 0).getTime();
      case "sender":
        return String(transaction.sender || "");
      case "receiver":
        return String(transaction.receiver || "");
      case "corridor":
        return `${transaction.sender_country || ""} -> ${destinationCountry || ""}`;
      case "amount":
        return Number(transaction.amount || 0);
      case "risk_level":
        return { None: 0, Low: 1, Medium: 2, High: 3 }[
          transaction.risk_level || "None"
        ];
      case "risk_score":
        return Number(transaction.risk_score || 0);
      case "status":
        return transaction.flagged ? 1 : 0;
      default:
        return String(transaction[key] || "");
    }
  };

  const sortedTransactions = useMemo(() => {
    const sorted = [...filteredTransactions];
    sorted.sort((left, right) => {
      const leftValue = getSortableValue(left, sortConfig.key);
      const rightValue = getSortableValue(right, sortConfig.key);

      if (leftValue < rightValue) {
        return sortConfig.direction === "asc" ? -1 : 1;
      }
      if (leftValue > rightValue) {
        return sortConfig.direction === "asc" ? 1 : -1;
      }
      return 0;
    });
    return sorted;
  }, [filteredTransactions, sortConfig]);

  const totalPages = Math.max(1, Math.ceil(sortedTransactions.length / rowsPerPage));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedTransactions = useMemo(() => {
    const startIndex = (currentPage - 1) * rowsPerPage;
    return sortedTransactions.slice(startIndex, startIndex + rowsPerPage);
  }, [currentPage, rowsPerPage, sortedTransactions]);

  const pageStart = sortedTransactions.length === 0 ? 0 : (currentPage - 1) * rowsPerPage + 1;
  const pageEnd = Math.min(currentPage * rowsPerPage, sortedTransactions.length);

  const getSortLabel = (key) => {
    if (sortConfig.key !== key) {
      return "Sort";
    }
    return sortConfig.direction === "asc" ? "Ascending" : "Descending";
  };

  const renderSortIcon = (key) => {
    const active = sortConfig.key === key;
    const direction = active ? sortConfig.direction : null;

    return (
      <span
        className={`inline-flex items-center text-[10px] ${
          active ? "text-indigo-600" : "text-slate-400"
        }`}
      >
        {direction === "asc" ? "▲" : direction === "desc" ? "▼" : "↕"}
      </span>
    );
  };

  const handleSort = (key) => {
    setSortConfig((current) => {
      if (current.key === key) {
        return {
          key,
          direction: current.direction === "asc" ? "desc" : "asc",
        };
      }

      return {
        key,
        direction: key === "sender" || key === "receiver" || key === "corridor" || key === "id" ? "asc" : "desc",
      };
    });
  };

  const getStatusClasses = (flagged) =>
    flagged
      ? "border border-red-200 bg-red-100 text-red-700"
      : "border border-emerald-200 bg-emerald-100 text-emerald-700";

  const getRiskClasses = (riskLevel) => {
    if (riskLevel === "High") {
      return "border border-red-200 bg-red-50 text-red-700";
    }
    if (riskLevel === "Medium") {
      return "border border-amber-200 bg-amber-50 text-amber-700";
    }
    if (riskLevel === "Low") {
      return "border border-sky-200 bg-sky-50 text-sky-700";
    }
    return "border border-slate-200 bg-slate-100 text-slate-600";
  };

  async function handleGenerateReport() {
    try {
      setAgentLoading(true);
      setAgentError("");
      setAgentFallbackUsed(false);
      setAgentFallbackReason("");

      const response = await fetch(`${API_BASE_URL}/api/ai-report`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          mode: agentMode,
          prompt: agentPrompt.trim() || undefined,
          summary: agentMode === "report" ? agentSummary : false,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || `Request failed with status ${response.status}`
        );
      }

      setAgentReport(data.report_text || "");
      setAgentModel(data.model || "");
      setAgentFallbackUsed(Boolean(data.fallback_used));
      setAgentFallbackReason(data.fallback_reason || "");
      setAgentOpen(true);
    } catch (err) {
      console.error(err);
      setAgentError(err.message || "Unable to generate the AI report.");
      setAgentOpen(true);
    } finally {
      setAgentLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 p-6 md:p-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-indigo-600">
              Monitoring Dashboard
            </p>
            <h1 className="mt-2 text-3xl font-bold text-slate-900">
              Transaction Compliance Overview
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-600">
              Review transaction corridors, risk signals, and suspicious
              activity patterns from the latest database-backed monitoring feed.
            </p>
          </div>
          <div className="rounded-2xl bg-white px-5 py-4 shadow-sm ring-1 ring-slate-200">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Total Amount Reviewed
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {formatCurrency(metrics.totalAmount)}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Avg risk score {formatRiskScore(metrics.averageRiskScore)}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm font-medium text-slate-500">Transactions</p>
            <p className="mt-3 text-3xl font-bold text-slate-900">
              {metrics.totalTransactions}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              Records available for analyst review.
            </p>
          </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm font-medium text-slate-500">Flagged</p>
            <p className="mt-3 text-3xl font-bold text-red-600">
              {metrics.flaggedTransactions}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              Transactions with derived monitoring matches.
            </p>
          </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm font-medium text-slate-500">Compliant</p>
            <p className="mt-3 text-3xl font-bold text-emerald-600">
              {metrics.compliantTransactions}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              Transactions currently below alert thresholds.
            </p>
          </div>
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <p className="text-sm font-medium text-slate-500">Suspicious</p>
            <p className="mt-3 text-3xl font-bold text-amber-600">
              {metrics.suspiciousTransactions}
            </p>
            <p className="mt-2 text-sm text-slate-500">
              Explicit suspicious or sanctions-linked records.
            </p>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[1.1fr_1.1fr_1.1fr_1.3fr]">
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start gap-4">
              <div className="rounded-2xl bg-indigo-50 p-3 text-indigo-700">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="h-6 w-6"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h10M4 18h7" />
                </svg>
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Review Flow
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {reviewFlowSummary}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  API to monitoring to analyst review is active.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start gap-4">
              <div className="rounded-2xl bg-red-50 p-3 text-red-700">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="h-6 w-6"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 9v4m0 4h.01M4.93 19h14.14c1.54 0 2.5-1.67 1.73-3L13.73 3c-.77-1.33-2.69-1.33-3.46 0L3.2 16c-.77 1.33.19 3 1.73 3z"
                  />
                </svg>
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Active Hits
                </p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {metrics.flaggedTransactions}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  Strongest corridor: {topCorridor.corridor}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start gap-4">
              <div className="rounded-2xl bg-amber-50 p-3 text-amber-700">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="h-6 w-6"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M8 21h8M12 17v4M7 4h10l-1 7a4 4 0 01-4 3 4 4 0 01-4-3L7 4z"
                  />
                </svg>
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Top Hit Rule
                </p>
                <p className="mt-1 text-lg font-bold text-slate-900">
                  {topRuleHit.rule}
                </p>
                <p className="mt-2 text-sm text-slate-500">
                  {topRuleHit.count} triggered records
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Risk Mix
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Flagged vs suspicious vs compliant
                </p>
                <div className="mt-4 space-y-2 text-sm text-slate-600">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
                    <span>Flagged {metrics.flaggedTransactions}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                    <span>Suspicious {metrics.suspiciousTransactions}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    <span>Compliant {metrics.compliantTransactions}</span>
                  </div>
                </div>
              </div>
              <div className="relative">
                <div
                  className="h-24 w-24 rounded-full"
                  style={chartSegments.style}
                />
                <div className="absolute inset-3 flex items-center justify-center rounded-full bg-white text-center">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Records</p>
                    <p className="text-lg font-bold text-slate-900">
                      {metrics.totalTransactions}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="overflow-hidden rounded-3xl bg-white shadow-sm ring-1 ring-slate-200">
            <div className="border-b border-slate-200 px-6 py-5">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <h2 className="text-xl font-semibold text-slate-900">
                    Transaction Review Table
                  </h2>
                  <p className="text-sm text-slate-500">
                    Structured for corridor analysis, risk scoring, and alert
                    reasoning.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm text-slate-500">
                    <span>Show</span>
                    <select
                      value={rowsPerPage}
                      onChange={(event) => setRowsPerPage(Number(event.target.value))}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                    <span>rows</span>
                  </label>
                  <div className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">
                    {pageStart}-{pageEnd} of {sortedTransactions.length} filtered
                  </div>
                </div>
              </div>
            </div>

            <div className="border-b border-slate-200 bg-slate-50/80 px-6 py-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search ID, party, corridor, type, purpose..."
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                />
                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">All statuses</option>
                  <option value="flagged">Flagged only</option>
                  <option value="compliant">Compliant only</option>
                </select>
                <select
                  value={countryFilter}
                  onChange={(event) => setCountryFilter(event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">All countries</option>
                  {countries.map((country) => (
                    <option key={country} value={country}>
                      {country}
                    </option>
                  ))}
                </select>
                <select
                  value={riskFilter}
                  onChange={(event) => setRiskFilter(event.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">All risk levels</option>
                  <option value="High">High risk</option>
                  <option value="Medium">Medium risk</option>
                  <option value="Low">Low risk</option>
                  <option value="None">No risk</option>
                </select>
              </div>
            </div>

            {loading ? (
              <div className="px-6 py-16 text-center text-slate-500">
                Loading transactions...
              </div>
            ) : error ? (
              <div className="px-6 py-16 text-center">
                <p className="text-lg font-semibold text-red-600">{error}</p>
                <p className="mt-2 text-sm text-slate-500">
                  Check that the backend API is running on `{API_BASE_URL}`.
                </p>
              </div>
            ) : transactions.length === 0 ? (
              <div className="px-6 py-16 text-center text-slate-500">
                No transactions available yet.
              </div>
            ) : filteredTransactions.length === 0 ? (
              <div className="px-6 py-16 text-center text-slate-500">
                No transactions match the current filters.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("date")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Transaction. ${getSortLabel("date")}`}
                        >
                          <span>Transaction</span>
                          {renderSortIcon("date")}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("sender")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Parties. ${getSortLabel("sender")}`}
                        >
                          <span>Parties</span>
                          {renderSortIcon("sender")}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("corridor")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Corridor. ${getSortLabel("corridor")}`}
                        >
                          <span>Corridor</span>
                          {renderSortIcon("corridor")}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("amount")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Value. ${getSortLabel("amount")}`}
                        >
                          <span>Value</span>
                          {renderSortIcon("amount")}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("risk_score")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Risk. ${getSortLabel("risk_score")}`}
                        >
                          <span>Risk</span>
                          {renderSortIcon("risk_score")}
                        </button>
                      </th>
                      <th className="px-6 py-4 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("status")}
                          className="inline-flex items-center gap-2 transition hover:text-slate-900"
                          aria-label={`Review status. ${getSortLabel("status")}`}
                        >
                          <span>Review Status</span>
                          {renderSortIcon("status")}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {paginatedTransactions.map((tx) => {
                      const destinationCountry = tx.receiver_country || tx.country;
                      const corridor = [tx.sender_country, destinationCountry]
                        .filter(Boolean)
                        .join(" -> ");

                      return (
                        <tr
                          key={tx.id}
                          className="align-top transition-colors hover:bg-slate-50"
                        >
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="font-semibold text-slate-900">
                              {tx.id}
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              {formatDate(tx.date)}
                            </div>
                            <div className="mt-3 flex flex-wrap gap-2">
                              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                                {tx.transaction_type || "Unknown type"}
                              </span>
                              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                                {tx.channel || "Unknown channel"}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="space-y-3">
                              <div>
                                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                  Sender
                                </p>
                                <p className="mt-1 font-medium text-slate-900">
                                  {tx.sender}
                                </p>
                              </div>
                              <div>
                                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                  Receiver
                                </p>
                                <p className="mt-1 font-medium text-slate-900">
                                  {tx.receiver}
                                </p>
                              </div>
                              <p className="text-xs text-slate-500">
                                {tx.purpose || "No purpose provided"}
                              </p>
                            </div>
                          </td>
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="font-medium text-slate-900">
                              {corridor || "Unknown corridor"}
                            </div>
                            <div className="mt-2 flex flex-wrap gap-2 text-xs">
                              <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-medium text-indigo-700">
                                From {tx.sender_country || "N/A"}
                              </span>
                              <span className="rounded-full bg-sky-50 px-2.5 py-1 font-medium text-sky-700">
                                To {destinationCountry || "N/A"}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="text-base font-semibold text-slate-900">
                              {formatCurrency(tx.amount)}
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              Currency {tx.currency || "USD"}
                            </div>
                          </td>
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="space-y-3">
                              <span
                                className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getRiskClasses(
                                  tx.risk_level
                                )}`}
                              >
                                {tx.risk_level || "None"}
                              </span>
                              <div>
                                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                  Risk score
                                </p>
                                <p className="mt-1 font-medium text-slate-900">
                                  {formatRiskScore(tx.risk_score)}
                                </p>
                              </div>
                              <div className="flex flex-wrap gap-2 text-xs">
                                {tx.is_suspicious ? (
                                  <span className="rounded-full bg-amber-50 px-2.5 py-1 font-medium text-amber-700">
                                    Suspicious
                                  </span>
                                ) : null}
                                {tx.sanctions_hit ? (
                                  <span className="rounded-full bg-red-50 px-2.5 py-1 font-medium text-red-700">
                                    Sanctions hit
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-5 text-sm text-slate-700">
                            <div className="space-y-3">
                              <span
                                className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${getStatusClasses(
                                  tx.flagged
                                )}`}
                              >
                                {tx.flagged ? "Flagged" : "Compliant"}
                              </span>
                              {tx.flag_reasons?.length > 0 ? (
                                <div className="space-y-2">
                                  {tx.flag_reasons.slice(0, 3).map((reason) => (
                                    <div
                                      key={`${tx.id}-${reason.rule}-${reason.description}`}
                                      className="rounded-xl bg-slate-50 px-3 py-2"
                                    >
                                      <p className="text-xs font-semibold text-slate-700">
                                        {reason.rule}
                                      </p>
                                      <p className="mt-1 text-xs text-slate-500">
                                        {reason.description}
                                      </p>
                                    </div>
                                  ))}
                                  {tx.flag_reasons.length > 3 ? (
                                    <p className="text-xs text-slate-400">
                                      +{tx.flag_reasons.length - 3} more signals
                                    </p>
                                  ) : null}
                                </div>
                              ) : (
                                <p className="text-xs text-slate-400">
                                  No active alert reasons.
                                </p>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!loading && !error && sortedTransactions.length > 0 ? (
              <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50/80 px-6 py-4 md:flex-row md:items-center md:justify-between">
                <p className="text-sm text-slate-500">
                  Showing {pageStart}-{pageEnd} of {sortedTransactions.length} filtered records
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCurrentPage(1)}
                    disabled={currentPage === 1}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    First
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                    disabled={currentPage === 1}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Previous
                  </button>
                  <span className="rounded-lg bg-white px-3 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-200">
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPage((page) => Math.min(totalPages, page + 1))
                    }
                    disabled={currentPage === totalPages}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Next
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={currentPage === totalPages}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Last
                  </button>
                </div>
              </div>
            ) : null}
        </div>
      </div>

      <div
        className={`fixed bottom-24 right-6 z-50 h-[min(70vh,680px)] w-[calc(100vw-3rem)] max-w-md transform rounded-3xl bg-slate-950 text-white shadow-2xl ring-1 ring-slate-800 transition-all duration-300 ${
          agentOpen
            ? "translate-y-0 opacity-100"
            : "pointer-events-none translate-y-4 opacity-0"
        }`}
      >
        <div className="flex h-full flex-col">
          <div className="border-b border-slate-800 px-5 py-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">
                  AI Agent
                </p>
                <h2 className="mt-2 text-lg font-semibold">
                  Compliance Assistant
                </h2>
                <p className="mt-2 text-sm text-slate-300">
                  Ask database-grounded questions or generate a flagged
                  transactions report.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAgentOpen(false)}
                className="rounded-full border border-slate-700 p-2 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                aria-label="Close assistant"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  className="h-5 w-5"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAgentMode("prompt")}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  agentMode === "prompt"
                    ? "bg-indigo-500 text-white"
                    : "border border-slate-700 text-slate-300 hover:bg-slate-800"
                }`}
              >
                Direct Prompt
              </button>
              <button
                type="button"
                onClick={() => setAgentMode("report")}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  agentMode === "report"
                    ? "bg-indigo-500 text-white"
                    : "border border-slate-700 text-slate-300 hover:bg-slate-800"
                }`}
              >
                Report
              </button>
            </div>

            <textarea
              value={agentPrompt}
              onChange={(event) => setAgentPrompt(event.target.value)}
              rows={5}
              placeholder={
                agentMode === "prompt"
                  ? "Ask about project data, e.g. Which corridors have the most alerts?"
                  : "Optional custom report prompt, e.g. Summarize the highest-risk transactions and next steps."
              }
              className="w-full rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/30"
            />

            {agentMode === "report" ? (
              <label className="flex items-center gap-3 text-sm text-slate-300">
                <input
                  type="checkbox"
                  checked={agentSummary}
                  onChange={(event) => setAgentSummary(event.target.checked)}
                  className="h-4 w-4 rounded border-slate-500 bg-slate-900 text-indigo-500"
                />
                Generate a shorter executive summary
              </label>
            ) : (
              <p className="text-sm text-slate-400">
                Prompt mode returns answers grounded in the current project
                transactions and monitoring signals.
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleGenerateReport}
                disabled={agentLoading}
                className="rounded-xl bg-indigo-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {agentLoading
                  ? "Generating..."
                  : agentMode === "prompt"
                    ? "Ask Assistant"
                    : "Generate Report"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAgentPrompt("");
                  setAgentSummary(false);
                }}
                className="rounded-xl border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800"
              >
                Clear
              </button>
            </div>

            <div className="rounded-2xl bg-slate-900/80 p-4 ring-1 ring-slate-800">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold text-white">
                  {agentMode === "prompt" ? "Assistant Response" : "Report Output"}
                </p>
                {agentModel ? (
                  <span className="rounded-full bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300">
                    {agentModel}
                  </span>
                ) : null}
              </div>

              {agentError ? (
                <p className="mt-3 text-sm text-red-300">{agentError}</p>
              ) : agentReport ? (
                <div className="mt-3 space-y-3">
                  {agentFallbackUsed ? (
                    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm text-amber-100">
                      <p className="font-semibold">
                        AI model unavailable, showing fallback output
                      </p>
                      {agentFallbackReason ? (
                        <p className="mt-1 text-amber-200">
                          {agentFallbackReason}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <pre className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-200">
                    {agentReport}
                  </pre>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-400">
                  Ask about flagged transactions, risk corridors, rules, or
                  generate a compliance summary from the current dataset.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setAgentOpen((current) => !current)}
        className="fixed bottom-6 right-6 z-50 flex h-16 w-16 items-center justify-center rounded-full bg-slate-900 text-white shadow-xl ring-4 ring-white/80 transition hover:scale-105 hover:bg-indigo-600"
        aria-label="Open AI assistant"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-7 w-7"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M9 3h6m-9 7h12m-9 7h6M5.5 7.5a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zm10 0a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zm-10 9a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zm10 0a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0z"
          />
        </svg>
      </button>
    </div>
  );
}

export default TransactionsTable;
