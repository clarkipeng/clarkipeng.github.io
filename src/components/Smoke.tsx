import { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowRight } from 'lucide-react';

const brushes = { vel: 'Push', smoke: 'Draw', havoc: 'Scatter' } as const;
export type Brush = keyof typeof brushes;

interface FluidConfig {
    velocityDecay?: number;
    smokeDiffusion?: number;
}

interface SmokeProps {
    onWin?: () => void;
    onNextImage?: () => void;
    width?: number;
    height?: number;
    style?: React.CSSProperties;
    className?: string;
    backgroundColor?: string;
    showUI?: boolean;
    initialImage?: string;
    initialCaption?: string;
    brushMode: Brush;
    onBrushModeChange: (mode: Brush) => void;
    config?: FluidConfig;
}

type SmokeColor = { r: number; g: number; b: number; t: number };
type SmokeCell = {
    color: string;
    smoke: SmokeColor;
    div: number;
    isSolid: boolean;
};

export const Smoke = ({
    onWin = () => { },
    onNextImage,
    width,
    height,
    style,
    className,
    backgroundColor = '#1a1a1a',
    showUI = true,
    initialImage,
    initialCaption,
    brushMode,
    onBrushModeChange,
    config = {}
}: SmokeProps) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    // Interaction state
    const isMouseDownRef = useRef(false);
    const lastMousePosRef = useRef({ x: 0, y: 0 }); // for delta calculation
    const hoverPosRef = useRef({ x: 0, y: 0 }); // for visualization
    const isMouseOverRef = useRef(false);

    const [arrowIndicator, setArrowIndicator] = useState("off"); // false = off, true = subpoints
    const arrowIndicatorRef = useRef(false);
    const changeArrowMode = (e: React.ChangeEvent<HTMLSelectElement>) => {
        setArrowIndicator(e.target.value);
        arrowIndicatorRef.current = e.target.value == 'on';
    };
    // Brush mode is controlled by parent, just keep a ref for physics loop
    const brushModeRef = useRef(brushMode);

    // Keep ref in sync with prop
    useEffect(() => {
        brushModeRef.current = brushMode;
    }, [brushMode]);

    const changeBrushMode = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const val = e.target.value as Brush;
        onBrushModeChange(val);
    };
    const [gridLines, setGridLines] = useState(false);
    const gridLinesRef = useRef(false);
    const changeGridMode = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const val = e.target.value === 'off';
        setGridLines(val);
        gridLinesRef.current = val;
    };

    const [renderMode, setRenderMode] = useState('smoke');
    const renderModeRef = useRef('smoke');
    const changeRenderMode = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const newVal = e.target.value;
        setRenderMode(newVal);
        renderModeRef.current = newVal;
    };

    const [velocityDecay, setVelocityDecay] = useState(config.velocityDecay ?? 0.9);
    const velocityDecayRef = useRef(config.velocityDecay ?? 0.9);
    const handleVelocityDecayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = parseFloat(e.target.value);
        setVelocityDecay(val);
        velocityDecayRef.current = val;
    };

    const [smokeDiffusionRate, setSmokeDiffusionRate] = useState(config.smokeDiffusion ?? 0.0);
    const smokeDiffusionRateRef = useRef(config.smokeDiffusion ?? 0.0);
    const handleSmokeDiffusionRateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = parseFloat(e.target.value);
        setSmokeDiffusionRate(val);
        smokeDiffusionRateRef.current = val;
    };

    const MINRES = 130;
    const UPSCALE = 2;

    const OMEGA = 1.7;
    const BRUSH_FORCE = 1.0;
    const SMOKE_TEMP = 100;
    const AMBIENT_TEMP = 20;
    const NOISE_STRENGTH = 10;
    const GRAVITY = 1;
    const BUOYANCY_FACTOR_TEMP = 0.5;
    const BUOYANCY_FACTOR_SMOKE = 0.0;//0.002;

    // Measure the actual space between the header and controls, in simulation cells.
    const gridSizeRef = useRef({ cols: 0, rows: 0, cellSize: 1 });
    const gridBounds = useCallback(() => {
        const { clientWidth: w, clientHeight: h } = containerRef.current!;
        const size = Math.max(1, Math.floor(Math.min(w, h) / MINRES));
        gridSizeRef.current.cellSize = size;
        return { cols: Math.floor(w / size), rows: Math.floor(h / size) };
    }, []);

    const boardRef = useRef<SmokeCell[][]>([]);
    const velocityXRef = useRef<number[][]>([]);
    const velocityYRef = useRef<number[][]>([]);
    const tempVelocityXRef = useRef<number[][]>([]);
    const tempVelocityYRef = useRef<number[][]>([]);
    const tempSmokeRef = useRef<SmokeColor[][]>([]);

    const initGrid = useCallback((cols: number, rows: number) => {
        gridSizeRef.current.cols = cols;
        gridSizeRef.current.rows = rows;

        boardRef.current = Array(cols).fill(0).map(() =>
            Array(rows).fill(0).map(() => ({ color: '#1a1a1a', smoke: { r: 0, g: 0, b: 0, t: AMBIENT_TEMP }, div: 0, isSolid: false }))
        );
        // Walls
        for (let i = 0; i < cols; i++) {
            boardRef.current[i][0].isSolid = true;
            boardRef.current[i][rows - 1].isSolid = true;
        }
        for (let j = 0; j < rows; j++) {
            boardRef.current[0][j].isSolid = true;
            boardRef.current[cols - 1][j].isSolid = true;
        }

        velocityXRef.current = Array(cols - 1).fill(0).map(() => Array(rows).fill(0).map(() => 0));
        velocityYRef.current = Array(cols).fill(0).map(() => Array(rows - 1).fill(0).map(() => 0));
        tempVelocityXRef.current = Array(cols - 1).fill(0).map(() => Array(rows).fill(0));
        tempVelocityYRef.current = Array(cols).fill(0).map(() => Array(rows - 1).fill(0));
        tempSmokeRef.current = Array(cols).fill(0).map(() => Array(rows).fill(0).map(() => ({ r: 0, g: 0, b: 0, t: 0 })));

        if (canvasRef.current) {
            canvasRef.current.width = cols * gridSizeRef.current.cellSize;
            canvasRef.current.height = rows * gridSizeRef.current.cellSize;
        }
    }, []);

    const randomize = () => {
        const board = boardRef.current;
        const velocityX = velocityXRef.current;
        const velocityY = velocityYRef.current;

        for (let i = 1; i < gridSizeRef.current.cols - 1; i++) {
            for (let j = 1; j < gridSizeRef.current.rows - 1; j++) {
                if (board[i][j].isSolid) continue;
                if (i < gridSizeRef.current.cols - 1) velocityX[i][j] = Math.random() * 2 - 1;
                if (j < gridSizeRef.current.rows - 1) velocityY[i][j] = Math.random() * 2 - 1;
                board[i][j].smoke = { r: Math.random() * 64, g: Math.random() * 64, b: Math.random() * 64, t: AMBIENT_TEMP };
            }
        }
    };

    // Shared image loading logic (with optional caption rendered as smoke text)
    const loadImageToGrid = useCallback((img: HTMLImageElement, caption?: string) => {
        const { cols: maxCols, rows: maxRows } = gridBounds();
        let w = img.width, h = img.height;
        const scale = Math.min(maxCols / w, maxRows / h);
        w = Math.floor(w * scale);
        h = Math.floor(h * scale);
        initGrid(w, h);

        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext('2d');
        if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);

            // Draw caption text on top of image
            if (caption) {
                ctx.fillStyle = '#fff';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.font = '600 16px Inter';
                const size = Math.min(16, 16 * (w - 12) / ctx.measureText(caption).width);
                ctx.font = `600 ${size}px Inter`;
                ctx.fillText(caption, w / 2, h - 10);
            }

            const data = ctx.getImageData(0, 0, w, h).data;
            const board = boardRef.current;
            for (let j = 0; j < h; j++) {
                for (let i = 0; i < w; i++) {
                    if (i > 0 && i < w - 1 && j > 0 && j < h - 1) {
                        const idx = (j * w + i) * 4;
                        board[i][j].smoke = { r: data[idx], g: data[idx + 1], b: data[idx + 2], t: AMBIENT_TEMP };
                    }
                }
            }
        }
    }, [gridBounds, initGrid]);

    const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const img = new Image();
        img.onload = () => loadImageToGrid(img);
        img.src = URL.createObjectURL(file);
    };

    // Render text to grid as smoke
    const loadTextToGrid = useCallback((text: string) => {
        const { cols: w, rows: h } = gridBounds();
        initGrid(w, h);

        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext('2d');
        if (ctx) {
            ctx.fillStyle = '#000';
            ctx.fillRect(0, 0, w, h);

            // Draw text
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            // Keep whole words clear of the theme switch at mid-right.
            ctx.font = '500 14px Inter';
            const lines: string[] = [];
            const limit = w - 2 * Math.ceil(60 / gridSizeRef.current.cellSize);
            for (const word of text.split(' ')) {
                const line = lines.at(-1);
                if (line && ctx.measureText(line + ' ' + word).width <= limit) lines[lines.length - 1] += ' ' + word;
                else lines.push(word);
            }
            lines.forEach((line, i) => ctx.fillText(line, w / 2, h / 2 + (i - (lines.length - 1) / 2) * 20, limit));

            const data = ctx.getImageData(0, 0, w, h).data;
            const board = boardRef.current;
            for (let j = 0; j < h; j++) {
                for (let i = 0; i < w; i++) {
                    if (i > 0 && i < w - 1 && j > 0 && j < h - 1) {
                        const idx = (j * w + i) * 4;
                        const brightness = data[idx];
                        if (brightness > 50) {
                            board[i][j].smoke = { r: brightness, g: brightness, b: brightness, t: SMOKE_TEMP };
                            board[i][j].isSolid = true;
                        }
                    }
                }
            }
        }
    }, [gridBounds, initGrid]);

    useEffect(() => {
        const container = containerRef.current!;
        const img = initialImage ? new Image() : null;
        const resize = () => {
            if (container.clientWidth < MINRES || container.clientHeight < MINRES) return;
            if (img?.naturalWidth) loadImageToGrid(img, initialCaption);
            else if (!img && initialCaption) loadTextToGrid(initialCaption);
            else {
                const { cols, rows } = gridBounds();
                initGrid(cols, rows);
            }
        };
        if (img && initialImage) {
            img.crossOrigin = 'anonymous';
            img.onload = resize;
            img.src = initialImage;
        }
        const observer = new ResizeObserver(resize);
        observer.observe(container);
        return () => {
            observer.disconnect();
            if (img) img.onload = null;
        };
    }, [initialImage, initialCaption, loadImageToGrid, loadTextToGrid, gridBounds, initGrid]);

    // Shared helper: interpolate velocityX at position (x, y) in cell units
    // velocityX[i][j] is at (i + 0.5, j)
    const sampleVX = (x: number, y: number): number => {
        const velocityX = velocityXRef.current;
        const sx = x - 0.5;
        const sy = y;
        const i = Math.floor(sx);
        const j = Math.floor(sy);
        const fx = sx - i;
        const fy = sy - j;

        const i0 = Math.max(0, Math.min(i, gridSizeRef.current.cols - 2));
        const i1 = Math.max(0, Math.min(i + 1, gridSizeRef.current.cols - 2));
        const j0 = Math.max(0, Math.min(j, gridSizeRef.current.rows - 1));
        const j1 = Math.max(0, Math.min(j + 1, gridSizeRef.current.rows - 1));

        return (1 - fx) * (1 - fy) * velocityX[i0][j0] +
            fx * (1 - fy) * velocityX[i1][j0] +
            (1 - fx) * fy * velocityX[i0][j1] +
            fx * fy * velocityX[i1][j1];
    };

    // Shared helper: interpolate velocityY at position (x, y) in cell units
    // velocityY[i][j] is at (i, j + 0.5)
    const sampleVY = (x: number, y: number): number => {
        const velocityY = velocityYRef.current;
        const sx = x;
        const sy = y - 0.5;
        const i = Math.floor(sx);
        const j = Math.floor(sy);
        const fx = sx - i;
        const fy = sy - j;

        const i0 = Math.max(0, Math.min(i, gridSizeRef.current.cols - 1));
        const i1 = Math.max(0, Math.min(i + 1, gridSizeRef.current.cols - 1));
        const j0 = Math.max(0, Math.min(j, gridSizeRef.current.rows - 2));
        const j1 = Math.max(0, Math.min(j + 1, gridSizeRef.current.rows - 2));

        return (1 - fx) * (1 - fy) * velocityY[i0][j0] +
            fx * (1 - fy) * velocityY[i1][j0] +
            (1 - fx) * fy * velocityY[i0][j1] +
            fx * fy * velocityY[i1][j1];
    };

    const sampleSmoke = (x: number, y: number): { r: number; g: number; b: number; t: number } => {
        const smoke = boardRef.current;
        const cols = gridSizeRef.current.cols;
        const rows = gridSizeRef.current.rows;

        const sx = x - 0.5;
        const sy = y - 0.5;
        const i = Math.floor(sx);
        const j = Math.floor(sy);
        const fx = sx - i;
        const fy = sy - j;

        const i0 = Math.max(0, Math.min(i, cols - 1));
        const i1 = Math.max(0, Math.min(i + 1, cols - 1));
        const j0 = Math.max(0, Math.min(j, rows - 1));
        const j1 = Math.max(0, Math.min(j + 1, rows - 1));

        // Safety check - verify cells exist
        if (!smoke[i0]?.[j0] || !smoke[i1]?.[j0] || !smoke[i0]?.[j1] || !smoke[i1]?.[j1]) {
            return { r: 0, g: 0, b: 0, t: AMBIENT_TEMP };
        }

        return {
            r: (1 - fx) * (1 - fy) * smoke[i0][j0].smoke.r + fx * (1 - fy) * smoke[i1][j0].smoke.r + (1 - fx) * fy * smoke[i0][j1].smoke.r + fx * fy * smoke[i1][j1].smoke.r,
            g: (1 - fx) * (1 - fy) * smoke[i0][j0].smoke.g + fx * (1 - fy) * smoke[i1][j0].smoke.g + (1 - fx) * fy * smoke[i0][j1].smoke.g + fx * fy * smoke[i1][j1].smoke.g,
            b: (1 - fx) * (1 - fy) * smoke[i0][j0].smoke.b + fx * (1 - fy) * smoke[i1][j0].smoke.b + (1 - fx) * fy * smoke[i0][j1].smoke.b + fx * fy * smoke[i1][j1].smoke.b,
            t: (1 - fx) * (1 - fy) * smoke[i0][j0].smoke.t + fx * (1 - fy) * smoke[i1][j0].smoke.t + (1 - fx) * fy * smoke[i0][j1].smoke.t + fx * fy * smoke[i1][j1].smoke.t
        };
    };

    // Interaction Handlers
    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        isMouseOverRef.current = true;
        isMouseDownRef.current = true;
        const rect = canvasRef.current!.getBoundingClientRect();
        hoverPosRef.current = lastMousePosRef.current = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
    };
    const handleMouseUp = () => {
        isMouseDownRef.current = false;
    };

    // Apply brush effect at a position - can be called from mouse move or physics loop
    // When dx/dy are provided (mouse moving), it interpolates along the stroke line
    const applyBrushEffect = (x: number, y: number, lastX?: number, lastY?: number, dx: number = 0, dy: number = 0) => {
        const radius = 2;
        const CS = gridSizeRef.current.cellSize;

        // Calculate bounds - when moving, include both current and last positions
        const minX = lastX !== undefined ? Math.min(x, lastX) : x;
        const maxX = lastX !== undefined ? Math.max(x, lastX) : x;
        const minY = lastY !== undefined ? Math.min(y, lastY) : y;
        const maxY = lastY !== undefined ? Math.max(y, lastY) : y;

        const Xmin = Math.max(1, Math.floor(minX / CS) - radius);
        const Xmax = Math.min(gridSizeRef.current.cols - 2, Math.floor(maxX / CS) + radius);
        const Ymin = Math.max(1, Math.floor(minY / CS) - radius);
        const Ymax = Math.min(gridSizeRef.current.rows - 2, Math.floor(maxY / CS) + radius);

        for (let cx = Xmin; cx <= Xmax; cx++) {
            for (let cy = Ymin; cy <= Ymax; cy++) {
                if (!boardRef.current[cx] || boardRef.current[cx][cy]?.isSolid) continue;

                const cellCenterX = (cx + 0.5) * CS;
                const cellCenterY = (cy + 0.5) * CS;

                let distSq: number;

                // If we have a line segment (mouse is moving), project onto it
                if (lastX !== undefined && lastY !== undefined && (dx !== 0 || dy !== 0)) {
                    const lenSq = dx * dx + dy * dy;
                    const u = Math.max(0, Math.min(1, ((cellCenterX - lastX) * dx + (cellCenterY - lastY) * dy) / lenSq));
                    const projX = lastX + u * dx;
                    const projY = lastY + u * dy;
                    distSq = (cellCenterX - projX) ** 2 + (cellCenterY - projY) ** 2;
                } else {
                    // Point brush (stationary or physics loop)
                    distSq = (cellCenterX - x) ** 2 + (cellCenterY - y) ** 2;
                }

                if (distSq < (radius * CS) ** 2) {
                    const falloff = Math.exp(-distSq / ((radius * CS) ** 2));
                    const force = BRUSH_FORCE * falloff;

                    if (brushModeRef.current === 'vel' && (dx !== 0 || dy !== 0)) {
                        velocityXRef.current[cx][cy] += dx * force;
                        velocityYRef.current[cx][cy] += dy * force;
                    } else if (brushModeRef.current === 'smoke') {
                        const smoke = boardRef.current[cx][cy].smoke;
                        smoke.r = 255;
                        smoke.g = 255;
                        smoke.b = 255;
                        smoke.t = SMOKE_TEMP;
                    } else if (brushModeRef.current === 'havoc') {
                        velocityXRef.current[cx][cy] += (Math.random() * 2 - 1) * NOISE_STRENGTH * force * 100;
                        velocityYRef.current[cx][cy] += (Math.random() * 2 - 1) * NOISE_STRENGTH * force * 100;
                    }
                }
            }
        }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (!e.isPrimary || !canvasRef.current) return;

        const rect = canvasRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        // Update hover position for visualization
        hoverPosRef.current = { x, y };
        isMouseOverRef.current = true;

        if (!isMouseDownRef.current) {
            // Just update last pos so start of drag is smooth
            lastMousePosRef.current = { x, y };
            return;
        }

        const lastX = lastMousePosRef.current.x;
        const lastY = lastMousePosRef.current.y;

        const dx = x - lastX;
        const dy = y - lastY;

        // Update last position
        lastMousePosRef.current = { x, y };

        // Apply brush effect with movement delta and line interpolation
        applyBrushEffect(x, y, lastX, lastY, dx, dy);
    };

    // Physics Loop
    useEffect(() => {
        let lastTime = performance.now();
        let animationId: number;

        const physics = () => {
            const cols = gridSizeRef.current.cols;
            const rows = gridSizeRef.current.rows;

            const board = boardRef.current;
            const velocityX = velocityXRef.current;
            const velocityY = velocityYRef.current;

            // Don't run physics until board is initialized
            if (!board || board.length === 0 || !velocityX.length || !velocityY.length) {
                animationId = requestAnimationFrame(physics);
                return;
            }

            const now = performance.now();
            const dt = Math.min((now - lastTime) / 1000, 0.1); // clamp to avoid instability
            lastTime = now;

            const vel_decay = dt * velocityDecayRef.current;//Math.exp(dt * Math.log(velocityDecayRef.current));
            // Linear diffusion rate based on slider
            const diffuse_rate = Math.max(0, Math.min(1, smokeDiffusionRateRef.current * dt));

            if (dt <= 0) {
                animationId = requestAnimationFrame(physics);
                return;
            }

            // Apply continuous brush effect when mouse is held down (for smoke/havoc modes)
            if (isMouseDownRef.current && isMouseOverRef.current &&
                (brushModeRef.current === 'smoke' || brushModeRef.current === 'havoc')) {
                applyBrushEffect(hoverPosRef.current.x, hoverPosRef.current.y);
            }

            const newVelocityX = tempVelocityXRef.current;
            const newVelocityY = tempVelocityYRef.current;
            const newSmoke = tempSmokeRef.current;

            // Advect velocityX
            for (let i = 0; i < cols; i++) {
                for (let j = 0; j < rows; j++) {
                    // smoke calculation
                    const x = i + 0.5;
                    const y = j + 0.5;
                    const vx = sampleVX(x, y);
                    const vy = sampleVY(x, y);
                    const prevX = x - vx * dt;
                    const prevY = y - vy * dt;
                    newSmoke[i][j] = sampleSmoke(prevX, prevY);

                    // Position of this velocity sample in cell units
                    if (i < cols - 1) {
                        const x = i + 0.5;
                        const y = j;

                        const vx = sampleVX(x, y);
                        const vy = sampleVY(x, y);
                        const prevX = x - vx * dt;
                        const prevY = y - vy * dt;

                        let additional = 0;
                        if (brushModeRef.current == "havoc") {
                            additional += (Math.random() * 2 - 1) * NOISE_STRENGTH * dt;
                        }
                        newVelocityX[i][j] = sampleVX(prevX, prevY) + additional;
                    }
                    if (j < rows - 1) {
                        const x = i;
                        const y = j + 0.5;

                        const vx = sampleVX(x, y);
                        const vy = sampleVY(x, y);
                        const prevX = x - vx * dt;
                        const prevY = y - vy * dt;

                        const s = sampleSmoke(prevX, prevY);

                        const reltemp = s.t - AMBIENT_TEMP;
                        const smoke_conc = s.r + s.g + s.b;
                        const buoyancy = (-BUOYANCY_FACTOR_TEMP * reltemp + BUOYANCY_FACTOR_SMOKE * smoke_conc) * GRAVITY;

                        let additional = buoyancy * dt
                        if (brushModeRef.current == "havoc") {
                            additional += (Math.random() * 2 - 1) * NOISE_STRENGTH * dt;
                        }
                        newVelocityY[i][j] = sampleVY(prevX, prevY) + additional;
                    }

                }
            }
            // Copy new velocities back
            for (let i = 0; i < cols; i++) {
                for (let j = 0; j < rows; j++) {
                    const cell = board[i][j];
                    const prevSolid = cell.isSolid;
                    if (i < cols - 1) {
                        velocityX[i][j] = (1 - vel_decay) * newVelocityX[i][j];

                        const rightSolid = board[i + 1][j].isSolid;
                        if (prevSolid || rightSolid) velocityX[i][j] = 0;
                    }
                    if (j < rows - 1) {
                        velocityY[i][j] = (1 - vel_decay) * newVelocityY[i][j];

                        const bottomSolid = board[i][j + 1].isSolid;
                        if (prevSolid || bottomSolid) velocityY[i][j] = 0;
                    }

                    if (prevSolid) continue;

                    //diffuse smoke from neighbors 
                    const laplacian = { r: 0, g: 0, b: 0, t: 0 }
                    let tot = 0
                    if (!board[i - 1][j].isSolid) {
                        laplacian.r += newSmoke[i - 1][j].r;
                        laplacian.g += newSmoke[i - 1][j].g;
                        laplacian.b += newSmoke[i - 1][j].b;
                        laplacian.t += newSmoke[i - 1][j].t;
                        tot++;
                    }
                    if (!board[i + 1][j].isSolid) {
                        laplacian.r += newSmoke[i + 1][j].r;
                        laplacian.g += newSmoke[i + 1][j].g;
                        laplacian.b += newSmoke[i + 1][j].b;
                        laplacian.t += newSmoke[i + 1][j].t;
                        tot++;
                    }
                    if (!board[i][j - 1].isSolid) {
                        laplacian.r += newSmoke[i][j - 1].r;
                        laplacian.g += newSmoke[i][j - 1].g;
                        laplacian.b += newSmoke[i][j - 1].b;
                        laplacian.t += newSmoke[i][j - 1].t;
                        tot++;
                    }
                    if (!board[i][j + 1].isSolid) {
                        laplacian.r += newSmoke[i][j + 1].r;
                        laplacian.g += newSmoke[i][j + 1].g;
                        laplacian.b += newSmoke[i][j + 1].b;
                        laplacian.t += newSmoke[i][j + 1].t;
                        tot++;
                    }
                    // A letter can enclose a single cell with no fluid neighbors.
                    if (!tot) continue;
                    cell.smoke = {
                        r: newSmoke[i][j].r + (laplacian.r / tot - newSmoke[i][j].r) * diffuse_rate,
                        g: newSmoke[i][j].g + (laplacian.g / tot - newSmoke[i][j].g) * diffuse_rate,
                        b: newSmoke[i][j].b + (laplacian.b / tot - newSmoke[i][j].b) * diffuse_rate,
                        t: newSmoke[i][j].t + (laplacian.t / tot - newSmoke[i][j].t) * diffuse_rate
                    };
                }
            }
            // === PRESSURE SOLVE ===
            for (let iter = 0; iter < 10; iter++) {
                for (let i = 1; i < cols - 1; i++) {
                    for (let j = 1; j < rows - 1; j++) {
                        const cell = board[i][j];
                        if (cell.isSolid) continue;

                        // Count non-solid neighbors and compute divergence for ALL edges
                        let s = 0; // number of fluid neighbors
                        if (!board[i - 1][j].isSolid) s++;
                        if (!board[i + 1][j].isSolid) s++;
                        if (!board[i][j - 1].isSolid) s++;
                        if (!board[i][j + 1].isSolid) s++;

                        if (s === 0) continue;

                        let div = 0;
                        div -= velocityX[i - 1][j]; // left edge
                        div += velocityX[i][j]; // right edge
                        div -= velocityY[i][j - 1]; // top edge
                        div += velocityY[i][j]; // bottom edge

                        // Solve for pressure: make divergence zero
                        const p = -div / s * OMEGA;
                        // Update velocities to cancel divergence
                        if (!board[i - 1][j].isSolid && i > 0) velocityX[i - 1][j] -= p;
                        if (!board[i + 1][j].isSolid && i < cols - 1) velocityX[i][j] += p;
                        if (!board[i][j - 1].isSolid && j > 0) velocityY[i][j - 1] -= p;
                        if (!board[i][j + 1].isSolid && j < rows - 1) velocityY[i][j] += p;

                        cell.div = div;
                    }
                }
            }
            animationId = requestAnimationFrame(physics);
        };
        animationId = requestAnimationFrame(physics);

        return () => cancelAnimationFrame(animationId);
    }, []);

    // Render Loop
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let animId: number;
        const render = () => {
            animId = requestAnimationFrame(render);
            const cols = gridSizeRef.current.cols;
            const rows = gridSizeRef.current.rows;
            const cellSize = gridSizeRef.current.cellSize;
            const pixelWidth = cols * cellSize;
            const pixelHeight = rows * cellSize;
            const board = boardRef.current;
            const mode = renderModeRef.current;

            if (!cols || !rows) return;
            const imageData = ctx.createImageData(pixelWidth, pixelHeight);
            const data = imageData.data;

            // Parse background color to RGB
            const bgR = parseInt(backgroundColor.slice(1, 3), 16) || 26;
            const bgG = parseInt(backgroundColor.slice(3, 5), 16) || 26;
            const bgB = parseInt(backgroundColor.slice(5, 7), 16) || 26;

            // Fill pixels
            const upscaleCols = cols * UPSCALE;
            const upscaleRows = rows * UPSCALE;
            const drawSize = cellSize / UPSCALE;

            for (let up_i = 0; up_i < upscaleCols; up_i++) {
                for (let up_j = 0; up_j < upscaleRows; up_j++) {
                    const i = Math.floor(up_i / UPSCALE);
                    const j = Math.floor(up_j / UPSCALE);

                    if (i >= cols || j >= rows) continue;

                    const cell = board[i][j];
                    let r = bgR, g = bgG, b = bgB;

                    if (!cell.isSolid || mode === 'smoke') {
                        const cx = (up_i + 0.5) / UPSCALE;
                        const cy = (up_j + 0.5) / UPSCALE;

                        if (mode === 'div') {
                            const absdiv = Math.min(Math.abs(cell.div) * 100, 1);
                            r = Math.floor(128 - absdiv * 127);
                            g = 50;
                            b = Math.floor(128 + absdiv * 127);
                        } else if (mode === 'vel') {
                            const vx = sampleVX(cx, cy);
                            const vy = sampleVY(cx, cy);
                            const speed = Math.sqrt(vx * vx + vy * vy);
                            const val = Math.min(speed * 0.01, 1);
                            r = Math.floor(26 + val * 200);
                            g = Math.floor(26 + val * 200);
                            b = Math.floor(26 + val * 229);
                        } else if (mode === 'smoke') {
                            const smoke = sampleSmoke(cx, cy);
                            r = Math.floor(smoke.r);
                            g = Math.floor(smoke.g);
                            b = Math.floor(smoke.b);
                        }
                    }

                    // Fill the sub-pixel block
                    const startPixelX = Math.floor(up_i * drawSize);
                    const startPixelY = Math.floor(up_j * drawSize);
                    const endPixelX = Math.floor((up_i + 1) * drawSize);
                    const endPixelY = Math.floor((up_j + 1) * drawSize);

                    for (let px = startPixelX; px < endPixelX; px++) {
                        for (let py = startPixelY; py < endPixelY; py++) {
                            const idx = (py * pixelWidth + px) * 4;
                            data[idx] = r;
                            data[idx + 1] = g;
                            data[idx + 2] = b;
                            data[idx + 3] = 255;
                        }
                    }
                }
            }
            ctx.putImageData(imageData, 0, 0);

            // Draw Arrows (Normal Grid)
            if (arrowIndicatorRef.current) {
                const arrowScale = gridSizeRef.current.cellSize * 0.5;

                for (let i = 0; i < gridSizeRef.current.cols; i++) {
                    for (let j = 0; j < gridSizeRef.current.rows; j++) {
                        if (board[i][j].isSolid) continue;

                        // Position in pixel coordinates (center of cell)
                        const px = (i + 0.5) * gridSizeRef.current.cellSize;
                        const py = (j + 0.5) * gridSizeRef.current.cellSize;

                        // Cell units
                        const cellX = i + 0.5;
                        const cellY = j + 0.5;

                        const vx = sampleVX(cellX, cellY);
                        const vy = sampleVY(cellX, cellY);

                        ctx.strokeStyle = '#4488ff';
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        ctx.moveTo(px, py);
                        ctx.lineTo(px + vx * arrowScale, py + vy * arrowScale);
                        ctx.stroke();
                    }
                }
            }

            // Draw grid lines
            if (gridLinesRef.current) {
                for (let i = 0; i <= gridSizeRef.current.cols; i++) {
                    ctx.beginPath();
                    ctx.moveTo(i * gridSizeRef.current.cellSize, 0);
                    ctx.lineTo(i * gridSizeRef.current.cellSize, pixelHeight);
                    ctx.stroke();
                }
                for (let i = 0; i <= gridSizeRef.current.rows; i++) {
                    ctx.beginPath();
                    ctx.moveTo(0, i * gridSizeRef.current.cellSize);
                    ctx.lineTo(pixelWidth, i * gridSizeRef.current.cellSize);
                    ctx.stroke();
                }
            }

        };

        animId = requestAnimationFrame(render);
        return () => cancelAnimationFrame(animId);
    }, [backgroundColor]);

    return (
        <div
            ref={containerRef}
            className={className}
            style={{
                width: width || '100vw',
                height: height || '100vh',
                background: backgroundColor,
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                ...style
            }}>
            <canvas
                ref={canvasRef}
                aria-label={initialCaption}
                style={{ display: 'block', cursor: 'crosshair', touchAction: 'none' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onLostPointerCapture={handleMouseUp}
                onPointerLeave={() => { isMouseOverRef.current = false; }}
            />

            {!showUI && (
                <div className="absolute inset-x-0 bottom-0 flex h-14 items-center justify-center gap-2 text-sm text-white">
                    <div role="group" aria-label="Brush" className="flex">
                        {(Object.keys(brushes) as Brush[]).map(mode => (
                            <button key={mode} type="button" aria-pressed={brushMode === mode}
                                className="h-11 px-3 text-white/65 transition-colors hover:text-white aria-pressed:text-white aria-pressed:underline underline-offset-8"
                                onClick={() => onBrushModeChange(mode)}>
                                {brushes[mode]}
                            </button>
                        ))}
                    </div>
                    {onNextImage && (
                        <button type="button" onClick={onNextImage} aria-label="Next image"
                            className="flex h-11 items-center gap-2 pr-3 before:mr-3 before:h-4 before:border-l before:border-white/30">
                            Next <ArrowRight aria-hidden="true" size={16} />
                        </button>
                    )}
                </div>
            )}

            {showUI && <>
                <button onClick={onWin} style={{ position: 'absolute', top: 24, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>Skip</button>
                <button onClick={randomize} style={{ position: 'absolute', top: 96, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>Randomize</button>
                <select onChange={changeBrushMode} value={brushMode} style={{ position: 'absolute', top: 144, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>
                    <option value="vel">Brush: Velocity</option>
                    <option value="smoke">Brush: Smoke</option>
                </select>
                <select onChange={changeArrowMode} value={arrowIndicator} style={{ position: 'absolute', top: 192, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>
                    <option value="off">Arrows Off</option>
                    <option value="on">Arrows On</option>
                </select>
                <select onChange={changeRenderMode} value={renderMode} style={{ position: 'absolute', top: 284, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>
                    <option value="div">Divergence</option>
                    <option value="vel">Velocity</option>
                    <option value="smoke">Smoke</option>
                </select>
                <select onChange={changeGridMode} value={gridLines ? 'on' : 'off'} style={{ position: 'absolute', top: 376, right: 24, padding: '12px 24px', background: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', zIndex: 100 }}>
                    <option value="on">Grid On</option>
                    <option value="off">Grid Off</option>
                </select>
                <div style={{ position: 'absolute', top: 360, left: 24, zIndex: 100 }}>
                    <label style={{ padding: '8px 16px', background: '#fff', borderRadius: 8, cursor: 'pointer', display: 'inline-block', fontFamily: 'monospace', fontSize: '14px' }}>
                        Upload Image
                        <input type="file" accept="image/*" onChange={handleImageUpload} style={{ display: 'none' }} />
                    </label>
                </div>
                <div style={{ position: 'absolute', top: 468, right: 24, width: 200, background: '#fff', padding: '12px', borderRadius: 8, zIndex: 100, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label style={{ fontSize: '14px', fontFamily: 'monospace' }}>Decay: {velocityDecay.toFixed(4)}</label>
                    <input type="range" min="0" max="1" step="0.001" value={velocityDecay} onChange={handleVelocityDecayChange} />
                </div>
                <div style={{ position: 'absolute', top: 560, right: 24, width: 200, background: '#fff', padding: '12px', borderRadius: 8, zIndex: 100, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label style={{ fontSize: '14px', fontFamily: 'monospace' }}>Diffusion: {smokeDiffusionRate.toFixed(4)}</label>
                    <input type="range" min="0" max="1" step="0.0001" value={smokeDiffusionRate} onChange={handleSmokeDiffusionRateChange} />
                </div>
            </>}
        </div>
    );
};
