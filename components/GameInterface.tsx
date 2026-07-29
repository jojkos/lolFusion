'use client';

import { useState, useEffect, useRef, useId } from 'react';
import { Loader2 } from 'lucide-react';
import Select, { StylesConfig, SelectInstance } from 'react-select';
import { THEMES } from '@/lib/constants';
import { computeBaseScore, computeFinalScore, BONUS_POINTS, HINT_ROLE_COST, HINT_ZOOM_COST, REVEAL_CHAMPION_COST } from '@/lib/scoring';
import { buildShareText } from '@/lib/share';
import { championNamesFrom, isCacheFresh, readChampCache, writeChampCache } from '@/lib/champions';
import {
    submitChampionGuess,
    submitThemeGuess,
    getSolution,
    submitGameStats,
    submitBonusSolved,
    getGameStats,
    recordUserResult,
    getUserStats,
    getChampionHint,
    getArchivePuzzle,
} from '@/app/actions';
import { getDeviceId } from '@/lib/device';
import { type UserStats } from '@/lib/stats';
import { hapticCorrect, hapticWrong, hapticWin } from '@/lib/haptics';
import { addSolvedDate } from '@/lib/solvedDates';
import HistoryDrawer from './HistoryDrawer';
import StatsModal from './StatsModal';
import {
    HeaderHUD,
    SlotRail,
    FiligreeCorner,
    SlotCelebration,
    WinCelebration,
    BonusCelebration,
    HelpModal,
    VictoryCard,
    WrongStrip,
    type Phase,
} from './arcane';

interface GameInterfaceProps {
    initialData: {
        imageUrl: string;
        date: string;
    } | null;
}

type Celebrate = 'slot' | 'win' | 'bonus' | null;

export default function GameInterface({ initialData }: GameInterfaceProps) {
    const [zoomLevel, setZoomLevel] = useState(3.0);
    const [guess, setGuess] = useState('');
    const [foundSlots, setFoundSlots] = useState<('A' | 'B')[]>([]);
    const [phase, setPhase] = useState<Phase>('phase1');
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [loading, setLoading] = useState(false);
    const [imageLoaded, setImageLoaded] = useState(false);
    const [championsList, setChampionsList] = useState<string[]>([]);
    const [imgDimensions, setImgDimensions] = useState({ width: 500, height: 500 });
    const [historyOpen, setHistoryOpen] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    const [statsOpen, setStatsOpen] = useState(false);

    const [deviceId, setDeviceId] = useState<string>('');
    const [userStats, setUserStats] = useState<UserStats | null>(null);

    const [wrongGuesses, setWrongGuesses] = useState<string[]>([]);
    const [attempts, setAttempts] = useState(0);
    const [givenUp, setGivenUp] = useState(false);
    const [revealedNames, setRevealedNames] = useState<{ A: string | null; B: string | null; Theme: string | null }>({ A: null, B: null, Theme: null });

    const [bonusStatus, setBonusStatus] = useState<'open' | 'solved' | 'skipped'>('open');
    const [baseScore, setBaseScore] = useState(0);

    const [hintPenalty, setHintPenalty] = useState(0);
    const [hintsUsed, setHintsUsed] = useState(0);
    const [roleHints, setRoleHints] = useState<{ A: string | null; B: string | null }>({ A: null, B: null });

    const [globalStats, setGlobalStats] = useState<{ distribution: Record<string, unknown>, total: number, bonus?: number } | null>(null);
    const [celebrate, setCelebrate] = useState<Celebrate>(null);
    const [shake, setShake] = useState(false);
    const [shareCopied, setShareCopied] = useState(false);
    const [isMobile, setIsMobile] = useState(false);
    const [practiceDate, setPracticeDate] = useState<string | null>(null);
    const [practiceImage, setPracticeImage] = useState<string | null>(null);

    // Practice derivations
    const isPractice = practiceDate !== null;
    const activePuzzle = isPractice ? { imageUrl: practiceImage ?? '', date: practiceDate! } : initialData;
    const activeDate = isPractice ? practiceDate! : undefined; // passed to date-param actions

    useEffect(() => {
        const mq = window.matchMedia('(max-width: 767px)');
        const update = () => setIsMobile(mq.matches);
        update();
        mq.addEventListener('change', update);
        return () => mq.removeEventListener('change', update);
    }, []);

    useEffect(() => { setDeviceId(getDeviceId()); }, []);

    const refreshUserStats = async (id: string) => {
        if (!id) return;
        const s = await getUserStats(id);
        if (s) setUserStats(s);
    };

    useEffect(() => { refreshUserStats(deviceId); }, [deviceId]);

    const recordDaily = async (over: { score: number; bonus: boolean; solved: boolean; givenUp: boolean; champTries: number; hints?: number }) => {
        if (!deviceId || !initialData) return;
        await recordUserResult(deviceId, { date: initialData.date, hints: hintsUsed, ...over });
        refreshUserStats(deviceId);
    };

    const enterPractice = async (date: string) => {
        const p = await getArchivePuzzle(date);
        if (!p) return;
        setPracticeImage(p.imageUrl);
        setPracticeDate(p.date);
        setPhase('phase1');
        setFoundSlots([]);
        setWrongGuesses([]);
        setAttempts(0);
        setGivenUp(false);
        setRevealedNames({ A: null, B: null, Theme: null });
        setBonusStatus('open');
        setBaseScore(0);
        setHintPenalty(0);
        setHintsUsed(0);
        setRoleHints({ A: null, B: null });
        setZoomLevel(3.0);
        setMessage(null);
        setImageLoaded(false);
        setHistoryOpen(false);
    };

    const exitPractice = () => window.location.reload();

    const selectId = useId();

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const resultsRef = useRef<HTMLDivElement>(null);

    const imageRef = useRef<HTMLImageElement | null>(null);
    const selectRef = useRef<SelectInstance<{ value: string; label: string }, false>>(null);

    // Fetch Champions Dynamically
    useEffect(() => {
        const fetchChampions = async () => {
            try {
                const vRes = await fetch('https://ddragon.leagueoflegends.com/api/versions.json');
                const versions = await vRes.json();
                const latest = versions[0];
                const cache = readChampCache();
                if (isCacheFresh(cache, latest, Date.now())) {
                    setChampionsList(cache!.names);
                    return;
                }
                const cRes = await fetch(`https://ddragon.leagueoflegends.com/cdn/${latest}/data/en_US/champion.json`);
                const data = await cRes.json();
                const names = championNamesFrom(data.data);
                setChampionsList(names);
                writeChampCache({ version: latest, names, fetchedAt: Date.now() });
            } catch (e) {
                const c = readChampCache();
                if (c) setChampionsList(c.names);
                console.error('Failed to fetch champions:', e);
            }
        };
        fetchChampions();
    }, []);

    const fetchGlobalStats = async () => {
        const stats = await getGameStats();
        if (stats) setGlobalStats(stats);
    };

    useEffect(() => {
        fetchGlobalStats();
        const interval = setInterval(() => {
            if (document.visibilityState === 'visible') fetchGlobalStats();
        }, 30000);
        return () => clearInterval(interval);
    }, []);

    // Auto-open Help on first visit
    useEffect(() => {
        try {
            if (!localStorage.getItem('fusion_seen_help') && initialData) {
                setHelpOpen(true);
                localStorage.setItem('fusion_seen_help', '1');
            }
        } catch {
            /* ignore */
        }
    }, []);

    // Restore from localStorage
    useEffect(() => {
        if (!initialData) return;
        const stored = localStorage.getItem('fusion_daily_status');
        if (stored) {
            try {
                const parsed = JSON.parse(stored);
                if (parsed.date === initialData.date) {
                    if (parsed.foundSlots) setFoundSlots(parsed.foundSlots);
                    if (parsed.wrongGuesses) setWrongGuesses(parsed.wrongGuesses);
                    if (parsed.attempts) setAttempts(parsed.attempts);
                    if (parsed.givenUp) setGivenUp(parsed.givenUp);
                    if (parsed.revealedNames) setRevealedNames(parsed.revealedNames);
                    if (typeof parsed.hintPenalty === 'number') setHintPenalty(parsed.hintPenalty);
                    if (typeof parsed.hintsUsed === 'number') setHintsUsed(parsed.hintsUsed);
                    if (parsed.roleHints) setRoleHints(parsed.roleHints);

                    if (parsed.solved) {
                        setPhase('won');
                        setZoomLevel(1.0);
                        if (typeof parsed.baseScore === 'number') setBaseScore(parsed.baseScore);
                        if (parsed.bonusStatus) setBonusStatus(parsed.bonusStatus);
                        setMessage({
                            ok: !parsed.givenUp,
                            text: parsed.givenUp ? 'The seal broke — the names were whispered to you.' : 'Welcome back — you already solved this.',
                        });
                        fetchGlobalStats();
                    } else if (parsed.zoomLevel) {
                        setZoomLevel(parsed.zoomLevel);
                    }
                }
            } catch (e) {
                console.error('Failed to parse local storage', e);
            }
        }
    }, [initialData]);

    const drawCanvas = () => {
        const canvas = canvasRef.current;
        const img = imageRef.current;
        if (!canvas || !img) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = imgDimensions.width;
        canvas.height = imgDimensions.height;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const w = canvas.width;
        const h = canvas.height;

        ctx.save();
        ctx.translate(w / 2, h / 2);
        ctx.scale(zoomLevel, zoomLevel);
        ctx.translate(-w / 2, -h / 2);
        ctx.drawImage(img, 0, 0, w, h);
        ctx.restore();
    };

    useEffect(() => {
        if (!activePuzzle?.imageUrl || !canvasRef.current) return;

        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.src = activePuzzle.imageUrl;

        img.onload = () => {
            imageRef.current = img;
            setImgDimensions({ width: img.naturalWidth, height: img.naturalHeight });
            setImageLoaded(true);
        };

        img.onerror = (e) => {
            console.error('Failed to load image:', e);
            setMessage({ ok: false, text: 'Error loading puzzle artifact.' });
            setImageLoaded(false);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activePuzzle?.imageUrl]);

    useEffect(() => {
        if (imageLoaded) drawCanvas();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoomLevel, imageLoaded, phase, imgDimensions]);

    const saveState = (newState: Record<string, unknown>) => {
        if (!initialData) return;
        if (isPractice) return; // never write daily status in practice mode
        const current = localStorage.getItem('fusion_daily_status');
        let data: Record<string, unknown> = current ? JSON.parse(current) : { date: initialData.date };
        if (data.date !== initialData.date) data = { date: initialData.date };
        const merged = { ...data, ...newState };
        localStorage.setItem('fusion_daily_status', JSON.stringify(merged));
    };

    const triggerCelebration = (kind: Celebrate) => {
        setCelebrate(kind);
        setTimeout(() => setCelebrate(null), kind === 'win' ? 2400 : 1200);
    };

    const triggerShake = () => {
        setShake(true);
        setTimeout(() => setShake(false), 400);
    };

    const finishWin = async (
        champTries: number,
        updatedRevealed: { A: string | null; B: string | null; Theme: string | null },
        newFound: ('A' | 'B')[],
    ) => {
        const score = computeBaseScore(champTries, hintPenalty);
        setBaseScore(score);
        setPhase('won');
        setBonusStatus('open');
        setZoomLevel(1.0);
        triggerCelebration('win');
        hapticWin();
        if (!isPractice) {
            await submitGameStats(champTries);
            fetchGlobalStats();
            recordDaily({ score, bonus: false, solved: true, givenUp: false, champTries });
        }
        addSolvedDate(activePuzzle!.date);
        saveState({
            foundSlots: newFound,
            phase: 'won',
            zoomLevel: 1.0,
            attempts: champTries,
            champTries,
            baseScore: score,
            bonusStatus: 'open',
            solved: true,
            revealedNames: updatedRevealed,
            hintPenalty,
            hintsUsed,
        });
        setTimeout(() => {
            if (!isMobile) resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }, 500);
    };

    const handleGuess = async (explicitGuess?: string) => {
        const finalGuess = explicitGuess || guess;
        if (!finalGuess) return;
        setLoading(true);
        setMessage(null);

        if (wrongGuesses.includes(finalGuess)) {
            setMessage({ ok: false, text: `"${finalGuess}" already attempted.` });
            setLoading(false);
            return;
        }

        if (phase === 'phase1') {
            const newAttempts = attempts + 1;
            setAttempts(newAttempts);
            const result = await submitChampionGuess(finalGuess, foundSlots, activeDate);

            if (result.correct && result.slot) {
                const newSlots = [...foundSlots, result.slot];
                setFoundSlots(newSlots);
                setMessage({ ok: true, text: result.message || `Champion identified — ${finalGuess}.` });
                setGuess('');

                const updatedRevealedNames = { ...revealedNames };
                if (result.slot === 'A') updatedRevealedNames.A = finalGuess;
                if (result.slot === 'B') updatedRevealedNames.B = finalGuess;
                setRevealedNames(updatedRevealedNames);

                if (result.gameStatus === 'won') {
                    // WIN: both champions found. Delegate to finishWin.
                    await finishWin(newAttempts, updatedRevealedNames, newSlots);
                } else {
                    triggerCelebration('slot');
                    hapticCorrect();
                    saveState({
                        foundSlots: newSlots,
                        phase: 'phase1',
                        attempts: newAttempts,
                        revealedNames: updatedRevealedNames,
                    });
                }
            } else {
                setMessage({ ok: false, text: result.message || `${finalGuess} — not a match. The vision narrows.` });
                const newZoom = Math.max(1.0, zoomLevel - 0.5);
                setZoomLevel(newZoom);
                const newWrong = [...wrongGuesses, finalGuess];
                setWrongGuesses(newWrong);
                setGuess('');
                triggerShake();
                hapticWrong();
                saveState({ zoomLevel: newZoom, wrongGuesses: newWrong, attempts: newAttempts });
            }
        }
        setLoading(false);
        setTimeout(() => { if (!isMobile) selectRef.current?.focus(); }, 0);
    };

    const handleGiveUp = async () => {
        if (!confirm('Surrender the rite? The solution will be revealed.')) return;
        const sol = await getSolution(activeDate);
        if (!sol) return;
        setGivenUp(true);
        const newRevealed = { A: sol.champA, B: sol.champB, Theme: sol.theme };
        setRevealedNames(newRevealed);
        setFoundSlots(['A', 'B']);
        setMessage({ ok: false, text: 'The seal breaks — solution revealed.' });
        setPhase('won');
        setBonusStatus('skipped');
        setZoomLevel(1.0);
        if (!isPractice) {
            localStorage.setItem(
                'fusion_daily_status',
                JSON.stringify({
                    date: initialData?.date,
                    solved: true,
                    givenUp: true,
                    revealedNames: newRevealed,
                    attempts: attempts,
                    bonusStatus: 'skipped',
                }),
            );
            recordDaily({ score: 0, bonus: false, solved: false, givenUp: true, champTries: attempts });
        }
        addSolvedDate(activePuzzle!.date);
    };

    const handleBonusGuess = async (explicitGuess?: string) => {
        const finalGuess = explicitGuess || guess;
        if (!finalGuess) return;
        if (wrongGuesses.includes(finalGuess)) {
            setMessage({ ok: false, text: `"${finalGuess}" already attempted.` });
            return;
        }
        setLoading(true);
        setMessage(null);
        const isCorrect = await submitThemeGuess(finalGuess, activeDate);
        if (isCorrect) {
            setBonusStatus('solved');
            setMessage({ ok: true, text: 'Bonus solved — the skin line is yours.' });
            setGuess('');
            triggerCelebration('bonus');
            hapticCorrect();
            const updated = { ...revealedNames, Theme: finalGuess };
            setRevealedNames(updated);
            saveState({ bonusStatus: 'solved', revealedNames: updated });
            if (!isPractice) {
                await submitBonusSolved();
                recordDaily({ score: computeFinalScore(baseScore, true), bonus: true, solved: true, givenUp: false, champTries: attempts });
                fetchGlobalStats();
            }
        } else {
            setMessage({ ok: false, text: `${finalGuess} — not the skin line.` });
            const newWrong = [...wrongGuesses, finalGuess];
            setWrongGuesses(newWrong);
            setGuess('');
            triggerShake();
            hapticWrong();
            // NOTE: no attempts++ — bonus guesses are penalty-free.
            saveState({ wrongGuesses: newWrong });
        }
        setLoading(false);
    };

    const handleSkipBonus = async () => {
        const sol = await getSolution(activeDate);
        const theme = sol?.theme ?? null;
        const updated = { ...revealedNames, Theme: theme };
        setRevealedNames(updated);
        setBonusStatus('skipped');
        saveState({ bonusStatus: 'skipped', revealedNames: updated });
    };

    const handleRoleHint = async () => {
        const slot: 'A' | 'B' | null = !foundSlots.includes('A') && !roleHints.A
            ? 'A'
            : !foundSlots.includes('B') && !roleHints.B
            ? 'B'
            : null;
        if (!slot) return;
        const hint = await getChampionHint(slot);
        if (!hint) return;
        const newRoles = { ...roleHints, [slot]: hint.role };
        const newPenalty = hintPenalty + HINT_ROLE_COST;
        const newUsed = hintsUsed + 1;
        setRoleHints(newRoles);
        setHintPenalty(newPenalty);
        setHintsUsed(newUsed);
        setMessage({ ok: true, text: `Hint: ${slot === 'A' ? 'FIND · 1' : 'FIND · 2'} is a ${hint.role}.` });
        saveState({ roleHints: newRoles, hintPenalty: newPenalty, hintsUsed: newUsed });
    };

    const handleRevealMore = () => {
        if (zoomLevel <= 1.0) return;
        const newZoom = Math.max(1.0, zoomLevel - 0.5);
        const newPenalty = hintPenalty + HINT_ZOOM_COST;
        const newUsed = hintsUsed + 1;
        setZoomLevel(newZoom);
        setHintPenalty(newPenalty);
        setHintsUsed(newUsed);
        hapticCorrect();
        saveState({ zoomLevel: newZoom, hintPenalty: newPenalty, hintsUsed: newUsed });
    };

    const handleRevealChampion = async () => {
        const slot: 'A' | 'B' | null = !foundSlots.includes('A') ? 'A' : !foundSlots.includes('B') ? 'B' : null;
        if (!slot) return;
        const sol = await getSolution(activeDate);
        if (!sol) return;
        const name = slot === 'A' ? sol.champA : sol.champB;
        const newFound = [...foundSlots, slot] as ('A' | 'B')[];
        const updatedRevealed = { ...revealedNames, [slot]: name };
        const newPenalty = hintPenalty + REVEAL_CHAMPION_COST;
        const newUsed = hintsUsed + 1;
        setFoundSlots(newFound);
        setRevealedNames(updatedRevealed);
        setHintPenalty(newPenalty);
        setHintsUsed(newUsed);
        hapticCorrect();
        if (newFound.includes('A') && newFound.includes('B')) {
            // Completing reveal wins the game (no guess → champTries unchanged = attempts).
            // Use the just-updated penalty for scoring.
            const score = computeBaseScore(attempts, newPenalty);
            setBaseScore(score);
            setPhase('won');
            setBonusStatus('open');
            setZoomLevel(1.0);
            triggerCelebration('win');
            hapticWin();
            if (!isPractice) {
                await submitGameStats(attempts);
                fetchGlobalStats();
                recordDaily({ score, bonus: false, solved: true, givenUp: false, champTries: attempts, hints: newUsed });
            }
            addSolvedDate(activePuzzle!.date);
            saveState({ foundSlots: newFound, phase: 'won', zoomLevel: 1.0, attempts, champTries: attempts, baseScore: score, bonusStatus: 'open', solved: true, revealedNames: updatedRevealed, hintPenalty: newPenalty, hintsUsed: newUsed });
            setTimeout(() => { if (!isMobile) resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 500);
        } else {
            setMessage({ ok: true, text: `Revealed: ${slot === 'A' ? 'FIND · 1' : 'FIND · 2'} is ${name}.` });
            saveState({ foundSlots: newFound, revealedNames: updatedRevealed, hintPenalty: newPenalty, hintsUsed: newUsed });
        }
    };

    const rawOptions = phase === 'phase1' ? championsList : THEMES;
    // Hide anything already resolved: wrong guesses, and champions that have
    // been identified (or hint-revealed) into a slot — re-picking those is
    // always a no-op, so leaving them in reads as "my pick didn't register".
    const usedOptions = new Set<string>(wrongGuesses);
    if (phase === 'phase1') {
        if (revealedNames.A) usedOptions.add(revealedNames.A);
        if (revealedNames.B) usedOptions.add(revealedNames.B);
    }
    const availableOptions = rawOptions.filter((opt) => !usedOptions.has(opt));
    const selectOptions = availableOptions.map((opt) => ({ value: opt, label: opt }));

    const canOpenFullImage = zoomLevel <= 1.0;

    const slots = {
        A: { name: revealedNames.A, found: foundSlots.includes('A') || (givenUp && !!revealedNames.A) },
        B: { name: revealedNames.B, found: foundSlots.includes('B') || (givenUp && !!revealedNames.B) },
        Theme: { name: revealedNames.Theme, found: phase === 'won' && !!revealedNames.Theme },
    };

    const solution = {
        champA: revealedNames.A || '???',
        champB: revealedNames.B || '???',
        theme: revealedNames.Theme || '???',
    };

    const selectStyles: StylesConfig<{ value: string; label: string }, false> = {
        control: (base, state) => ({
            ...base,
            backgroundColor: 'var(--panel-inner)',
            borderColor: state.isFocused ? 'var(--accent)' : 'var(--border)',
            borderRadius: 2,
            minHeight: 46,
            padding: '2px 4px',
            boxShadow: 'none',
            fontFamily: 'var(--font-body), Georgia, serif',
            '&:hover': { borderColor: 'var(--border-strong)' },
        }),
        menu: (base) => ({
            ...base,
            backgroundColor: 'var(--bg-1)',
            border: '1px solid var(--border-strong)',
            borderRadius: 2,
            marginTop: 4,
            zIndex: 50,
            overflow: 'hidden',
        }),
        menuList: (base) => ({ ...base, padding: 0, maxHeight: 220 }),
        option: (base, state) => ({
            ...base,
            backgroundColor: state.isFocused
                ? 'var(--bg-2)'
                : state.isSelected
                ? 'var(--bg-2)'
                : 'transparent',
            color: 'var(--ink)',
            cursor: 'pointer',
            fontFamily: 'var(--font-body), Georgia, serif',
            padding: '8px 12px',
            borderBottom: '1px solid var(--border)',
        }),
        singleValue: (base) => ({ ...base, color: 'var(--ink)' }),
        input: (base) => ({ ...base, color: 'var(--ink)' }),
        placeholder: (base) => ({ ...base, color: 'var(--ink-faint)' }),
        indicatorSeparator: () => ({ display: 'none' }),
        dropdownIndicator: (base) => ({
            ...base,
            color: 'var(--ink-faint)',
            '&:hover': { color: 'var(--accent)' },
        }),
    };

    const phaseCopy = phase === 'phase1'
        ? { label: 'STEP · 1', title: 'Identify the champions' }
        : { label: 'RESOLVED', title: 'Review your result' };

    return (
        <div className="flex flex-col">
            <HeaderHUD
                phase={phase}
                attempts={attempts}
                foundCount={foundSlots.length}
                streak={userStats?.currentStreak ?? 0}
                onOpenHistory={() => setHistoryOpen(true)}
                onOpenHelp={() => setHelpOpen(true)}
                onOpenStats={() => setStatsOpen(true)}
            />
            {/* PRACTICE banner — visible only when replaying a past puzzle */}
            {isPractice && (
                <div
                    className="flex w-full items-center justify-between px-5 py-2 font-mono text-[10px] tracking-[0.28em]"
                    style={{
                        background: 'var(--bg-2)',
                        borderBottom: '1px solid var(--border-strong)',
                        color: 'var(--accent-2)',
                    }}
                >
                    <span>PRACTICE · {practiceDate}</span>
                    <button
                        onClick={exitPractice}
                        className="cursor-pointer px-3.5 py-1 transition-opacity hover:opacity-80"
                        style={{
                            background: 'var(--accent)',
                            color: 'var(--bg-0)',
                            border: '1px solid var(--accent)',
                        }}
                    >
                        EXIT
                    </button>
                </div>
            )}

            <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-3 px-3 py-3 md:gap-8 md:px-8 md:py-7 lg:grid-cols-[minmax(0,1fr)_420px]">
                {/* LEFT: Artifact */}
                <div className="flex flex-col">
                    <div className="mx-auto w-full max-w-[min(100%,38vh)] md:max-w-[560px]">
                        <ArcaneArtifact
                            canvasRef={canvasRef}
                            phase={phase}
                            celebrate={celebrate}
                            imageLoaded={imageLoaded}
                            onOpenFull={() => {
                                if (canOpenFullImage && activePuzzle) window.open(activePuzzle.imageUrl, '_blank');
                            }}
                            canOpenFull={canOpenFullImage}
                            zoomLevel={zoomLevel}
                        />
                        <SlotRail slots={slots} phase={phase} roleHints={roleHints} />
                    </div>
                </div>

                {/* RIGHT: Control panel */}
                <div className="mx-auto flex w-full max-w-[560px] flex-col lg:max-w-none">
                    <div
                        className="relative px-3 py-3 md:min-h-[280px] md:px-[22px] md:py-5"
                        style={{ background: 'var(--panel)', border: '1px solid var(--border)' }}
                    >
                        <div className="border-b pb-[8px] md:pb-[10px]" style={{ borderColor: 'var(--border)' }}>
                            <div
                                className="font-[family-name:var(--font-mono)] text-[10px] tracking-[0.28em]"
                                style={{ color: 'var(--accent)' }}
                            >
                                {phaseCopy.label}
                            </div>
                            <div
                                className="mt-[4px] font-[family-name:var(--font-display)] text-[18px] font-semibold md:text-[22px]"
                                style={{ color: 'var(--ink)' }}
                            >
                                {phaseCopy.title}
                            </div>
                        </div>
                        {phase !== 'won' ? (
                            <div className="mt-[12px] md:mt-[18px]">
                                <div
                                    className="relative"
                                    style={{ animation: shake ? 'fusionShake 360ms ease' : 'none' }}
                                >
                                    <div className="flex gap-2">
                                        <div className="flex-1">
                                            {isMobile ? (
                                                <MobilePicker
                                                    value={guess}
                                                    options={availableOptions}
                                                    placeholder={phase === 'phase1' ? 'Type a champion name…' : 'Name the skin line…'}
                                                    disabled={loading}
                                                    onSelect={(val) => {
                                                        setGuess(val);
                                                        handleGuess(val);
                                                    }}
                                                />
                                            ) : (
                                                <Select
                                                    ref={selectRef}
                                                    instanceId={selectId}
                                                    inputId={`${selectId}-input`}
                                                    options={selectOptions}
                                                    value={guess ? { value: guess, label: guess } : null}
                                                    onChange={(option) => {
                                                        if (option) {
                                                            setGuess(option.value);
                                                            handleGuess(option.value);
                                                        }
                                                    }}
                                                    onInputChange={(value, action) => {
                                                        if (action.action === 'input-change') setGuess(value);
                                                    }}
                                                    inputValue={guess}
                                                    placeholder={phase === 'phase1' ? 'Type a champion name…' : 'Name the skin line…'}
                                                    styles={selectStyles}
                                                    isSearchable
                                                    isClearable={false}
                                                    blurInputOnSelect={false}
                                                    autoFocus
                                                    filterOption={(option, input) => {
                                                        const normalize = (s: string) => s.toLowerCase().replace(/['-\s]/g, '');
                                                        return normalize(option.label).startsWith(normalize(input));
                                                    }}
                                                    noOptionsMessage={() => guess.length > 0 ? 'No matches' : 'Start typing…'}
                                                    isLoading={loading}
                                                    menuPlacement="auto"
                                                />
                                            )}
                                        </div>
                                        <button
                                            onClick={() => handleGuess()}
                                            disabled={loading || !guess}
                                            className="cursor-pointer px-[22px] font-[family-name:var(--font-display)] text-[12px] font-bold tracking-[0.28em] transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                                            style={{
                                                background: loading || !guess ? 'transparent' : 'var(--accent)',
                                                color: loading || !guess ? 'var(--ink-faint)' : 'var(--bg-0)',
                                                border: '1px solid var(--accent)',
                                            }}
                                        >
                                            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'SUBMIT'}
                                        </button>
                                    </div>
                                </div>
                                {phase === 'phase1' && (
                                    <div className="mt-4">
                                        <div
                                            className="font-[family-name:var(--font-mono)] text-[10px] tracking-[0.14em]"
                                            style={{ color: 'var(--ink-dim)' }}
                                        >
                                            HINTS · spend points to reveal
                                        </div>

                                        <div className="mt-2 flex flex-wrap gap-2">
                                            {/* HINT: ROLE */}
                                            {(() => {
                                                const bothFound = foundSlots.includes('A') && foundSlots.includes('B');
                                                const bothRevealed = !!roleHints.A && !!roleHints.B;
                                                const aAvail = !foundSlots.includes('A') && !roleHints.A;
                                                const bAvail = !foundSlots.includes('B') && !roleHints.B;
                                                const disabled = bothFound || (!aAvail && !bAvail) || bothRevealed;
                                                return (
                                                    <HintButton onClick={handleRoleHint} disabled={disabled} glyph="◐" label="Reveal a role" cost="−10" />
                                                );
                                            })()}

                                            <HintButton onClick={handleRevealMore} disabled={zoomLevel <= 1.0} glyph="⊕" label="Zoom out" cost="−10" />

                                            <HintButton
                                                onClick={handleRevealChampion}
                                                disabled={foundSlots.includes('A') && foundSlots.includes('B')}
                                                glyph="✦"
                                                label="Reveal a champion"
                                                cost="−30"
                                            />
                                        </div>

                                        {/* Surrender — set apart below a divider */}
                                        <div
                                            className="mt-4 flex items-center justify-between border-t pt-3"
                                            style={{ borderColor: 'var(--border)' }}
                                        >
                                            <span className="text-[13px]" style={{ color: 'var(--ink-faint)' }}>Out of ideas?</span>
                                            <button
                                                onClick={handleGiveUp}
                                                className="cursor-pointer px-[15px] py-[8px] font-[family-name:var(--font-mono)] text-[11px] tracking-[0.12em] transition-colors hover:!bg-[var(--danger)] hover:!text-white"
                                                style={{ border: '1px solid var(--danger)', borderRadius: 2, background: 'transparent', color: 'var(--danger)' }}
                                            >
                                                SURRENDER
                                            </button>
                                        </div>
                                    </div>
                                )}
                                <WrongStrip guesses={wrongGuesses} message={message} />
                            </div>
                        ) : (
                            <div ref={resultsRef} className="mt-[10px]">
                                {bonusStatus === 'open' && (
                                    <div className="mb-4 border p-3 md:p-4"
                                        style={{ borderColor: 'var(--accent)', background: 'var(--panel-inner)' }}>
                                        <div className="mb-2 font-[family-name:var(--font-mono)] text-[10px] tracking-[0.28em]"
                                            style={{ color: 'var(--accent)' }}>
                                            ✦ BONUS · +{BONUS_POINTS}
                                        </div>
                                        <div className="mb-3 text-[15px]" style={{ color: 'var(--ink-dim)' }}>
                                            Name the shared skin line for a bonus.
                                        </div>
                                        <div className="flex gap-2">
                                            <div className="flex-1">
                                                {isMobile ? (
                                                    <MobilePicker
                                                        value={guess}
                                                        options={availableOptions}
                                                        placeholder="Name the skin line…"
                                                        disabled={loading}
                                                        onSelect={(val) => { setGuess(val); handleBonusGuess(val); }}
                                                    />
                                                ) : (
                                                    <Select
                                                        ref={selectRef}
                                                        instanceId={selectId}
                                                        inputId={`${selectId}-input`}
                                                        options={selectOptions}
                                                        value={guess ? { value: guess, label: guess } : null}
                                                        onChange={(option) => { if (option) { setGuess(option.value); handleBonusGuess(option.value); } }}
                                                        onInputChange={(value, action) => { if (action.action === 'input-change') setGuess(value); }}
                                                        inputValue={guess}
                                                        placeholder="Name the skin line…"
                                                        styles={selectStyles}
                                                        isSearchable
                                                        isClearable={false}
                                                        blurInputOnSelect={false}
                                                        filterOption={(option, input) => {
                                                            const normalize = (s: string) => s.toLowerCase().replace(/['-\s]/g, '');
                                                            return normalize(option.label).startsWith(normalize(input));
                                                        }}
                                                        noOptionsMessage={() => guess.length > 0 ? 'No matches' : 'Start typing…'}
                                                        isLoading={loading}
                                                        menuPlacement="auto"
                                                    />
                                                )}
                                            </div>
                                            <button
                                                onClick={handleSkipBonus}
                                                className="cursor-pointer px-[18px] font-[family-name:var(--font-mono)] text-[10px] tracking-[0.2em] transition-colors hover:text-[var(--accent)]"
                                                style={{ color: 'var(--ink-faint)', border: '1px solid var(--border)' }}
                                            >
                                                SKIP
                                            </button>
                                        </div>
                                        <WrongStrip guesses={wrongGuesses} message={message} />
                                    </div>
                                )}
                                <VictoryCard
                                    baseScore={baseScore}
                                    bonusSolved={bonusStatus === 'solved'}
                                    bonusStatus={bonusStatus}
                                    attempts={attempts}
                                    givenUp={givenUp}
                                    solution={solution}
                                    stats={globalStats}
                                    streak={userStats?.currentStreak ?? 0}
                                    shareCopied={shareCopied}
                                    practice={isPractice}
                                    onShare={() => {
                                        const text = buildShareText({
                                            date: activePuzzle?.date ?? '',
                                            attempts,
                                            givenUp,
                                            bonusSolved: bonusStatus === 'solved',
                                            streak: userStats?.currentStreak ?? 0,
                                            score: givenUp ? null : computeFinalScore(baseScore, bonusStatus === 'solved'),
                                            url: typeof window !== 'undefined' ? window.location.origin : '',
                                        });
                                        if (navigator.clipboard) {
                                            navigator.clipboard.writeText(text).then(() => {
                                                setShareCopied(true);
                                                setTimeout(() => setShareCopied(false), 2000);
                                            });
                                        }
                                    }}
                                />
                            </div>
                        )}
                    </div>

                    {/* Community strip — hidden in practice (stats reflect daily, not the archive puzzle) */}
                    {!isPractice && globalStats && globalStats.total > 0 && (
                        <div
                            className="mt-[14px] flex items-center justify-between px-[18px] py-[12px] font-[family-name:var(--font-mono)] text-[10px] tracking-[0.22em]"
                            style={{
                                background: 'var(--panel-inner)',
                                border: '1px solid var(--border)',
                            }}
                        >
                            <span style={{ color: 'var(--ink-faint)' }}>TODAY</span>
                            <span>
                                <span style={{ color: 'var(--accent)', fontWeight: 700 }}>
                                    {globalStats.total.toLocaleString()}
                                </span>
                                <span style={{ color: 'var(--ink-dim)' }}> SUMMONERS SOLVED</span>
                            </span>
                        </div>
                    )}
                </div>
            </div>

            {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
            {statsOpen && <StatsModal stats={userStats} onClose={() => setStatsOpen(false)} />}
            <HistoryDrawer isOpen={historyOpen} onClose={() => setHistoryOpen(false)} onPlay={enterPractice} />
        </div>
    );
}

// -------- HINT BUTTON --------
function HintButton({
    onClick, disabled, glyph, label, cost,
}: {
    onClick: () => void; disabled: boolean; glyph: string; label: string; cost: string;
}) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className="inline-flex cursor-pointer items-center gap-2 px-[13px] py-[9px] text-[14px] transition-colors hover:[border-color:var(--border-strong)] hover:[background:var(--panel-inner)] disabled:cursor-not-allowed disabled:opacity-40"
            style={{
                border: '1px solid var(--border)',
                borderRadius: 2,
                background: 'transparent',
                color: 'var(--ink)',
                fontFamily: 'var(--font-body), Georgia, serif',
            }}
        >
            <span style={{ color: 'var(--accent-2)' }}>{glyph}</span>
            <span>{label}</span>
            <span
                className="font-[family-name:var(--font-mono)] text-[11px]"
                style={{ padding: '2px 8px', borderRadius: 999, background: 'var(--panel-inner)', border: '1px solid var(--border)', color: 'var(--accent)' }}
            >
                {cost}
            </span>
        </button>
    );
}

// -------- MOBILE PICKER --------
function MobilePicker({
    value,
    options,
    placeholder,
    disabled,
    onSelect,
}: {
    value: string;
    options: string[];
    placeholder: string;
    disabled: boolean;
    onSelect: (v: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        setSearch('');
        const t = setTimeout(() => inputRef.current?.focus(), 50);
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            clearTimeout(t);
            document.body.style.overflow = prevOverflow;
        };
    }, [open]);

    const normalize = (s: string) => s.toLowerCase().replace(/['-\s]/g, '');
    const filtered = search
        ? options.filter((o) => normalize(o).startsWith(normalize(search)))
        : options;

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                disabled={disabled}
                className="flex h-[46px] w-full items-center justify-between px-3 text-left font-[family-name:var(--font-body)] transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                    backgroundColor: 'var(--panel-inner)',
                    border: '1px solid var(--border)',
                    borderRadius: 2,
                    color: value ? 'var(--ink)' : 'var(--ink-faint)',
                }}
            >
                <span className="truncate">{value || placeholder}</span>
                <span style={{ color: 'var(--ink-faint)' }}>▾</span>
            </button>

            {open && (
                <div
                    className="fixed inset-0 z-[100] flex flex-col"
                    style={{ background: 'var(--bg-0)' }}
                >
                    <div
                        className="flex items-center gap-2 p-3"
                        style={{ borderBottom: '1px solid var(--border-strong)', background: 'var(--panel)' }}
                    >
                        <input
                            ref={inputRef}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && filtered.length > 0) {
                                    e.preventDefault();
                                    setOpen(false);
                                    onSelect(filtered[0]);
                                }
                            }}
                            placeholder={placeholder}
                            enterKeyHint="go"
                            autoCapitalize="none"
                            autoCorrect="off"
                            className="h-[40px] flex-1 bg-transparent px-2 font-[family-name:var(--font-body)] outline-none"
                            style={{
                                color: 'var(--ink)',
                                border: '1px solid var(--border)',
                                borderRadius: 2,
                            }}
                        />
                        <button
                            type="button"
                            onClick={() => setOpen(false)}
                            className="cursor-pointer px-3 font-[family-name:var(--font-mono)] text-[11px] tracking-[0.22em]"
                            style={{ color: 'var(--ink-faint)' }}
                        >
                            CANCEL
                        </button>
                    </div>
                    <div className="flex-1 overflow-y-auto overscroll-contain">
                        {filtered.length === 0 ? (
                            <div
                                className="p-6 text-center font-[family-name:var(--font-body)]"
                                style={{ color: 'var(--ink-faint)' }}
                            >
                                {search ? 'No matches' : 'Start typing…'}
                            </div>
                        ) : (
                            filtered.map((opt, i) => {
                                const isTop = i === 0 && search.length > 0;
                                return (
                                    <button
                                        key={opt}
                                        type="button"
                                        onClick={() => {
                                            setOpen(false);
                                            onSelect(opt);
                                        }}
                                        className="flex w-full items-center justify-between px-4 py-3 text-left font-[family-name:var(--font-body)]"
                                        style={{
                                            color: isTop ? 'var(--accent-2)' : 'var(--ink)',
                                            background: isTop ? 'var(--bg-2)' : 'transparent',
                                            borderBottom: '1px solid var(--border)',
                                            borderLeft: isTop ? '3px solid var(--accent)' : '3px solid transparent',
                                            fontWeight: isTop ? 600 : 400,
                                        }}
                                    >
                                        <span className="truncate">{opt}</span>
                                        {isTop && (
                                            <span
                                                className="ml-3 shrink-0 font-[family-name:var(--font-mono)] text-[10px] tracking-[0.15em]"
                                                style={{ color: 'var(--accent)' }}
                                            >
                                                ↵ ENTER
                                            </span>
                                        )}
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </>
    );
}

// -------- ARCANE ARTIFACT FRAME --------
function ArcaneArtifact({
    canvasRef,
    phase,
    celebrate,
    imageLoaded,
    onOpenFull,
    canOpenFull,
    zoomLevel,
}: {
    canvasRef: React.RefObject<HTMLCanvasElement | null>;
    phase: Phase;
    celebrate: Celebrate;
    imageLoaded: boolean;
    onOpenFull: () => void;
    canOpenFull: boolean;
    zoomLevel: number;
}) {
    const reveal = Math.min(Math.max((3 - zoomLevel) / (3 - 1), 0), 1);

    return (
        <>
        <div className="relative aspect-square w-full">
            {/* Outer glow */}
            <div
                aria-hidden
                className="pointer-events-none absolute transition-opacity"
                style={{
                    inset: -14,
                    borderRadius: 4,
                    background:
                        'radial-gradient(ellipse at 50% 50%, var(--accent-glow) 0%, transparent 70%)',
                    filter: 'blur(18px)',
                    opacity: celebrate ? 1 : 0.7,
                    animation: celebrate === 'win' ? 'fusionWinGlow 1.2s ease-in-out infinite' : 'none',
                }}
            />
            {/* Filigree corners */}
            <FiligreeCorner position="tl" />
            <FiligreeCorner position="tr" />
            <FiligreeCorner position="bl" />
            <FiligreeCorner position="br" />
            {/* Frame */}
            <div
                className="absolute inset-0 overflow-hidden transition-shadow duration-500"
                style={{
                    border: '1px solid var(--border-strong)',
                    background: 'var(--bg-1)',
                    boxShadow: celebrate
                        ? 'inset 0 0 0 1px rgba(245,210,122,0.5), inset 0 0 80px rgba(245,210,122,0.25), 0 0 60px rgba(245,210,122,0.4), 0 20px 60px rgba(0,0,0,0.6)'
                        : 'inset 0 0 0 1px rgba(217,168,74,0.1), inset 0 0 60px rgba(217,168,74,0.08), 0 20px 60px rgba(0,0,0,0.6)',
                }}
            >
                <div
                    className="absolute overflow-hidden"
                    style={{ inset: 12, border: '1px solid var(--border)' }}
                >
                    <canvas
                        ref={canvasRef}
                        onClick={canOpenFull ? onOpenFull : undefined}
                        className={`block h-full w-full object-cover transition-all duration-700 ease-out ${canOpenFull ? 'cursor-pointer hover:opacity-90' : ''}`}
                    />
                    {/* Vignette */}
                    <div
                        aria-hidden
                        className="pointer-events-none absolute inset-0"
                        style={{
                            background:
                                'radial-gradient(ellipse at 50% 50%, transparent 50%, rgba(0,0,0,0.6) 100%)',
                        }}
                    />

                    {!imageLoaded && (
                        <div className="absolute inset-0 flex items-center justify-center">
                            <Loader2 className="h-10 w-10 animate-spin" style={{ color: 'var(--accent)' }} />
                        </div>
                    )}

                    {celebrate === 'slot' && <SlotCelebration />}
                    {celebrate === 'win' && <WinCelebration />}
                    {celebrate === 'bonus' && <BonusCelebration />}
                </div>
            </div>
            {/* Top plate */}
            <div
                className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap font-[family-name:var(--font-display)] text-[10px] uppercase tracking-[0.28em] md:text-[11px]"
                style={{
                    top: -14,
                    padding: '4px 22px',
                    background: 'var(--bg-0)',
                    border: '1px solid var(--border-strong)',
                    color: 'var(--accent-2)',
                }}
            >
                {phase === 'won' ? '✦ Complete ✦' : 'Step · 1'}
            </div>
            {/* Bottom plate */}
            {phase === 'won' && (
                <button
                    onClick={onOpenFull}
                    className="absolute left-1/2 -translate-x-1/2 cursor-pointer font-[family-name:var(--font-mono)] text-[10px] tracking-[0.2em] transition-colors hover:text-[var(--accent)]"
                    style={{
                        bottom: -14,
                        padding: '4px 14px',
                        background: 'var(--bg-0)',
                        border: '1px solid var(--border)',
                        color: 'var(--ink-dim)',
                    }}
                >
                    VIEW FULL
                </button>
            )}
        </div>
        {/* Reveal meter — phase1 only */}
        {phase === 'phase1' && (
            <div className="mt-2.5 flex items-center gap-2.5">
                <span
                    className="font-[family-name:var(--font-mono)] text-[9px] tracking-[0.28em]"
                    style={{ color: 'var(--ink-faint)' }}
                >
                    REVEAL
                </span>
                <div
                    className="flex-1"
                    style={{ height: 2, background: 'var(--border)', borderRadius: 1 }}
                >
                    <div
                        style={{
                            height: '100%',
                            width: `${reveal * 100}%`,
                            background: 'var(--accent)',
                            borderRadius: 1,
                            transition: 'width 0.5s ease',
                        }}
                    />
                </div>
            </div>
        )}
        </>
    );
}
