"use strict";
// --- Constants ---
// Characters that should trigger an automatic multiplication sign before a number
const BINARY_OPERATORS = ['+', '-', '×', '÷', '^', 'mod', 'P', 'C'];
const POSTFIX_UNARY_OPERATORS = ['!', '%'];
const PREFIX_UNARY_OPERATORS = ['√', 'sin', 'cos', 'tan', 'ln', 'log', 'abs', 'sinh', 'cosh', 'tanh', 'asin', 'acos', 'atan', 'asinh', 'acosh', 'atanh'];
const CONSTANTS = ['π', 'e'];
const AUTO_MULTIPLY_TRIGGERS = ['π', 'e', '!', '%', ')'];
const VALID_TERM_ENDINGS = [')', 'π', 'e', '%', '!']; // Characters that represent the end of a mathematical term
const PRECEDENCE = {
    '+': 1, '-': 1,
    '×': 2, '÷': 2, 'mod': 2, 'P': 2, 'C': 2,
    '^': 3,
    'UnaryMinus': 4
};
const ASSOCIATIVITY = {
    '+': 'Left', '-': 'Left',
    '×': 'Left', '÷': 'Left', 'mod': 'Left', 'P': 'Left', 'C': 'Left',
    '^': 'Right',
    'UnaryMinus': 'Right'
};
// --- State ---
let angleType = "deg";
let isCalculated = false;
let lastResult = "";
// --- Areas ---
const inputTextArea = document.getElementById('output-operation-input');
const outputResult = document.getElementById('output-result');
// --- Buttons ---
const btnClear = document.getElementById('btn-c');
const btnBackspace = document.getElementById('btn-backspace');
const btnMore = document.getElementById('btn-more');
const btnZero = document.getElementById('btn-zero');
const btnDecimal = document.getElementById('btn-decimal');
const btnAngleType = document.getElementById('btn-angle-type');
const angleTypeSpan = document.getElementById('angle-type-span');
const funcButtons = document.querySelectorAll('.func');
const btnFactorial = document.getElementById('btn-factorial');
const btnParenthesis = document.getElementById('btn-parenthesis');
const btnPercentage = document.getElementById('btn-percentage');
const btnReciprocal = document.getElementById('btn-reciprocal');
const btnSwitchSign = document.getElementById('btn-switch-sign');
const btnEquals = document.getElementById('btn-equals');
// --- Helpers ---
const isDigit = (char) => {
    return char !== undefined && /[0-9]/.test(char);
};
const getInput = () => inputTextArea.value;
const getLastChar = () => {
    const val = getInput();
    return val[val.length - 1];
};
const formatExpression = (expr) => {
    // Strip existing commas to prevent double-formatting
    const cleanExpr = expr.replace(/,/g, '');
    // Find all numbers (integers and decimals) and add commas only to the integer part
    return cleanExpr.replace(/\d+\.?\d*/g, (match) => {
        const parts = match.split('.');
        parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
        return parts.join('.');
    });
};
const setInput = (newVal) => {
    inputTextArea.value = formatExpression(newVal);
    inputTextArea.scrollLeft = inputTextArea.scrollWidth;
};
const appendStringToInput = (str) => {
    if (inputTextArea) {
        setInput(getInput() + str);
    }
};
/**
 * Traverses backwards through the string to find the starting index of the last term.
 */
const findLastTermSplitIndex = (str) => {
    let depth = 0;
    let i = str.length - 1;
    while (i >= 0) {
        const char = str[i];
        if (char === ')') {
            depth++;
        }
        else if (char === '(') {
            depth--;
            if (depth < 0)
                break;
        }
        else if (depth === 0) {
            if (['+', '-', '×', '÷', '^', 'P', 'C'].includes(char))
                break;
            if (char === 'd' && i >= 2 && str.slice(i - 2, i + 1) === 'mod')
                break;
        }
        i--;
    }
    return i + 1;
};
const createToken = (value) => {
    let type;
    if (isDigit(value[0]) || value[0] === '.') {
        type = 'Number';
    }
    else if (BINARY_OPERATORS.includes(value)) {
        type = 'BinaryOperator';
    }
    else if (POSTFIX_UNARY_OPERATORS.includes(value)) {
        type = 'PostfixUnary';
    }
    else if (PREFIX_UNARY_OPERATORS.includes(value)) {
        type = 'PrefixUnary';
    }
    else if (CONSTANTS.includes(value)) {
        type = 'Constant';
    }
    else if (value === '(') {
        type = 'LeftParen';
    }
    else if (value === ')') {
        type = 'RightParen';
    }
    else {
        type = 'Unknown';
    }
    return {
        type: type,
        value: value,
    };
};
/**
 * Checks if a calculation was just completed.
 * If so, resets the state and clears the output area, returning true so handlers can apply post-calculation logic.
 */
const handlePostCalculationState = () => {
    if (isCalculated) {
        isCalculated = false;
        outputResult.innerText = '';
        return true;
    }
    return false;
};
// --- Click Handlers ---
/**
 * Appends a number (1-9) to the input area.
 * Automatically inserts a multiplication sign if preceded by a constant or closing parenthesis.
 * Replaces standalone leading zeros to prevent octal evaluation errors.
 */
const handleNumberClick = (numStr) => {
    if (handlePostCalculationState())
        setInput('');
    const currentStr = getInput();
    const lastChar = getLastChar();
    const secondToLastChar = currentStr[currentStr.length - 2];
    // Check if the last character is a standalone leading zero
    if (lastChar === '0' && secondToLastChar !== '.' && !isDigit(secondToLastChar)) {
        // Replace the standalone '0' with the new number
        setInput(currentStr.slice(0, -1) + numStr);
        return;
    }
    if (AUTO_MULTIPLY_TRIGGERS.includes(lastChar)) {
        appendStringToInput('×' + numStr);
    }
    else {
        appendStringToInput(numStr);
    }
};
/**
 * Clears the entire input operation area and the result area.
 */
const handleClearClick = () => {
    if (inputTextArea) {
        setInput('');
    }
    if (outputResult) {
        outputResult.innerText = '';
    }
};
/**
 * Removes the last character or complete token from the input area.
 */
const handleBackspaceClick = () => {
    if (handlePostCalculationState()) {
        setInput(lastResult);
    }
    const currentStr = getInput();
    if (!currentStr)
        return;
    // Matches any of the specific multi-char tokens exactly at the end of the string ($)
    const tokenRegex = /(asinh\(|acosh\(|atanh\(|sinh\(|cosh\(|tanh\(|asin\(|acos\(|atan\(|sin\(|cos\(|tan\(|log\(|abs\(|ln\(|√\(|mod)$/;
    const match = currentStr.match(tokenRegex);
    if (match) {
        // Remove the matched token
        setInput(currentStr.slice(0, -match[0].length));
    }
    else {
        // Remove a single character
        setInput(currentStr.slice(0, -1));
    }
};
/**
 * Appends a zero to the input area, preventing multiple leading zeros.
 */
const handleZeroClick = () => {
    if (handlePostCalculationState())
        setInput('');
    const currentStr = getInput();
    const lastChar = getLastChar();
    const secondToLastChar = currentStr[currentStr.length - 2];
    // Prevent multiple leading zeros
    if (lastChar === '0' && secondToLastChar !== '.' && !isDigit(secondToLastChar)) {
        return;
    }
    if (AUTO_MULTIPLY_TRIGGERS.includes(lastChar)) {
        appendStringToInput('×0');
    }
    else {
        appendStringToInput('0');
    }
};
/**
 * Appends a decimal to the input, preventing multiple decimals in a single number.
 */
const handleDecimalClick = () => {
    if (handlePostCalculationState())
        setInput('');
    const currentStr = getInput();
    const lastChar = getLastChar();
    // Handle empty input case
    if (!currentStr) {
        appendStringToInput('0.');
        return;
    }
    if (lastChar === '.') {
        // Prevent consecutive decimals
        return;
    }
    if (AUTO_MULTIPLY_TRIGGERS.includes(lastChar)) {
        // If preceded by a constant or closed group, multiply by 0.
        appendStringToInput('×0.');
    }
    else if (!isDigit(lastChar)) {
        // If the last character is an operator or open parenthesis, append '0.'
        appendStringToInput('0.');
    }
    else {
        // Look backwards to see if the current number already has a decimal
        for (let i = currentStr.length - 1; i >= 0; i--) {
            const char = currentStr[i];
            if (char === '.') {
                return; // Decimal already exists in the current number
            }
            else if (!(isDigit(char) || char === ",")) {
                break; // Reached an operator, meaning we are safe to add a decimal
            }
        }
        appendStringToInput('.');
    }
};
/**
 * Appends an operator to the input if the preceding character is valid.
 */
const handleBasicOperatorClick = (operator) => {
    if (handlePostCalculationState()) {
        setInput(lastResult + operator);
        return;
    }
    const currentStr = getInput();
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // Exception: Allow a minus sign at the very beginning or after an opening parenthesis
    if (operator === '-' && (!currentStr || lastChar === '(')) {
        appendStringToInput(operator);
        return;
    }
    // If the last character is already an operator, replace it
    if (['+', '-', '×', '÷', '^'].includes(lastChar)) {
        // Prevent replacing a minus sign if it's the only character or follows an open parenthesis
        if (lastChar === '-' && (currentStr.length === 1 || currentStr[currentStr.length - 2] === '(')) {
            return;
        }
        // Allow a minus sign after ×, ÷, and ^
        if (['×', '÷', '^'].includes(lastChar) && operator === '-') {
            appendStringToInput('(' + operator);
            return;
        }
        setInput(currentStr.slice(0, -1) + operator);
        return;
    }
    // Only append the operator if the last character is a digit or in the valid list
    if (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar)) {
        appendStringToInput(operator);
    }
};
/**
 * Toggles the visibility of primary and secondary function buttons.
 * Since we have two buttons for each slot (one visible, one hidden),
 * we simply flip the 'hidden' class on all of them.
 */
const toggleFunctions = () => {
    var _a;
    funcButtons.forEach(btn => {
        btn.classList.toggle('hidden');
    });
    // Update the "more" indicator in the display
    const moreSpan = document.getElementById('more-span');
    if (moreSpan) {
        const isShifted = !((_a = document.getElementById('btn-sin')) === null || _a === void 0 ? void 0 : _a.classList.contains('hidden'));
        moreSpan.innerHTML = isShifted ? "" : "&#8644;";
    }
};
/**
 * Cycles the angle type between Degrees, Radians, and Gradians.
 * Updates both the active state display and the button text for the next state.
 */
const handleAngleTypeClick = () => {
    if (!btnAngleType || !angleTypeSpan)
        return;
    const currentBtnText = btnAngleType.innerText;
    if (currentBtnText === 'Rad') {
        angleType = 'rad';
        angleTypeSpan.innerText = 'Rad';
        btnAngleType.innerText = 'Grad';
    }
    else if (currentBtnText === 'Grad') {
        angleType = "grad";
        angleTypeSpan.innerText = 'Grad';
        btnAngleType.innerText = 'Deg';
    }
    else if (currentBtnText === 'Deg') {
        angleType = 'deg';
        angleTypeSpan.innerText = 'Deg';
        btnAngleType.innerText = 'Rad';
    }
};
/**
 * Appends a math function to the input area.
 * Automatically inserts a multiplication sign if preceded by a digit or constant.
 */
const handleMathFunctionClick = (funcStr) => {
    if (handlePostCalculationState()) {
        setInput(funcStr + lastResult + ')');
        return;
    }
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    const operatorsRequiringParenthesis = ['P', 'C', 'd', '^']; // 'd' matches the end of 'mod'
    if (operatorsRequiringParenthesis.includes(lastChar)) {
        // Enforce boundary after combinatorics and exponents: 5P => 5P(sin(
        appendStringToInput('(' + funcStr);
    }
    else if (isDigit(lastChar) || AUTO_MULTIPLY_TRIGGERS.includes(lastChar)) {
        appendStringToInput('×' + funcStr);
    }
    else {
        appendStringToInput(funcStr);
    }
};
/**
 * Appends a mathematical constant (π, e) to the input area.
 * Automatically inserts a multiplication sign if preceded by a digit, constant, factorial, percent, or closing parenthesis.
 */
const handleConstantClick = (constantStr) => {
    if (handlePostCalculationState())
        setInput('');
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    const operatorsRequiringParenthesis = ['P', 'C', 'd'];
    if (operatorsRequiringParenthesis.includes(lastChar)) {
        // Enforce boundary after combinatorics and exponents: 5P => 5P(π
        appendStringToInput('(' + constantStr);
    }
    else if (isDigit(lastChar) || AUTO_MULTIPLY_TRIGGERS.includes(lastChar)) {
        appendStringToInput('×' + constantStr);
    }
    else {
        appendStringToInput(constantStr);
    }
};
/**
 * Appends a factorial symbol (!) to the input area.
 * Only allows appending if the preceding character is a digit, π, e, %, or a closing parenthesis.
 */
const handleFactorialClick = () => {
    if (handlePostCalculationState()) {
        setInput(lastResult + '!');
        return;
    }
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // Only append the factorial if the last character is a digit or in the valid list
    if (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar)) {
        appendStringToInput('!');
    }
};
/**
 * Appends an open or close parenthesis based on the current input context.
 * Automatically inserts a multiplication sign before an open parenthesis if preceded by a digit or constant.
 */
const handleParenthesisClick = () => {
    if (handlePostCalculationState())
        setInput('');
    const currentStr = getInput();
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // Count existing open and close parentheses in the string
    const openCount = (currentStr.match(/\(/g) || []).length;
    const closeCount = (currentStr.match(/\)/g) || []).length;
    // Determine if it is mathematically valid to close a parenthesis right now
    const canClose = openCount > closeCount && (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar));
    if (canClose) {
        appendStringToInput(')');
    }
    else {
        // Opening a parenthesis. Check if we need a multiplication sign first.
        if (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar)) {
            appendStringToInput('×(');
        }
        else {
            appendStringToInput('(');
        }
    }
};
/**
 * Appends mod, nPr (P), or nCr (C) to the input area.
 * Only allows appending if the preceding character is a digit, ), π, e, or %.
 */
const handleCombinatoricsClick = (operatorStr) => {
    if (handlePostCalculationState()) {
        setInput(lastResult + operatorStr);
        return;
    }
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // Only append if the last character is a digit or in the valid list
    if (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar)) {
        appendStringToInput(operatorStr);
    }
};
/**
 * Appends a percentage symbol (%) to the input area.
 * Only allows appending if the preceding character is a digit, π, e, %, or a closing parenthesis.
 */
const handlePercentageClick = () => {
    if (handlePostCalculationState()) {
        setInput(lastResult + '%');
        return;
    }
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // Only append the percentage if the last character is a digit or in the valid list
    if (isDigit(lastChar) || VALID_TERM_ENDINGS.includes(lastChar)) {
        appendStringToInput('%');
    }
};
/**
 * Appends a reciprocal operation (1÷) to the current term.
 * It intelligently finds the start of the last term, wraps it in (1÷...),
 * or removes the wrapper if it already exists.
 */
const handleReciprocalClick = () => {
    if (handlePostCalculationState()) {
        setInput('(1÷' + lastResult + ')');
        return;
    }
    const currentStr = getInput();
    // Split the string into the prefix and the target term
    const splitIndex = findLastTermSplitIndex(currentStr);
    const prefix = currentStr.slice(0, splitIndex);
    let term = currentStr.slice(splitIndex);
    // 1) If the term is already safely wrapped in (1÷ ... ), unwrap it
    if (term.startsWith('(1÷') && term.endsWith(')')) {
        term = term.slice(3, -1);
    }
    // 2) If the term is just an open wrapper (e.g., clicked immediately after an operator), remove it
    else if (term === '(1÷') {
        term = '';
    }
    // 3) Default: Wrap the term in (1÷ ... )
    else {
        term = term !== '' ? '(1÷' + term + ')' : '(1÷';
    }
    setInput(prefix + term);
};
/**
 * Toggles the sign of the current term (+/-).
 * Intelligently parses backwards to determine the boundaries of the last term,
 * and either wraps it in (-...), removes existing wrap, or flips adjacent operators.
 */
const handleSwitchSignClick = () => {
    if (handlePostCalculationState()) {
        if (lastResult.startsWith('-')) {
            setInput(lastResult.slice(1));
        }
        else {
            setInput('(-' + lastResult + ')');
        }
        return;
    }
    const currentStr = getInput();
    const lastChar = getLastChar();
    if (lastChar === '.')
        return;
    // If the input is completely empty, start with a negative sign
    if (!currentStr) {
        appendStringToInput('-');
        return;
    }
    // If the last character is a plus sign, replace it with a minus sign
    if (currentStr.endsWith('+')) {
        setInput(currentStr.slice(0, -1) + '-');
        return;
    }
    const splitIndex = findLastTermSplitIndex(currentStr);
    let prefix = currentStr.slice(0, splitIndex);
    let term = currentStr.slice(splitIndex);
    // 1) If the term is already safely wrapped in (- ... ), unwrap it
    if (term.startsWith('(-') && term.endsWith(')')) {
        term = term.slice(2, -1);
    }
    // 2) If the prefix ends with a minus sign
    else if (prefix.endsWith('-')) {
        if (prefix === '-') {
            // Unary minus at the very start: -100 => 100
            prefix = '';
        }
        else if (prefix.endsWith('(-')) {
            // Preceded by an open parenthesis: (-6 => (6
            prefix = prefix.slice(0, -1);
        }
        else {
            // Check if it's a binary minus (e.g., 25-6)
            const charBeforeMinus = prefix[prefix.length - 2];
            if (isDigit(charBeforeMinus) || ['π', 'e', '!', '%', ')'].includes(charBeforeMinus)) {
                prefix = prefix.slice(0, -1) + '+'; // Convert to 25+6
            }
            else {
                // Unary minus following an unexpected operator fallback
                term = term !== '' ? '(-' + term + ')' : '(-';
            }
        }
    }
    // 3) Default: Wrap the positive term in (- ... )
    else {
        term = term !== '' ? '(-' + term + ')' : '(-';
    }
    setInput(prefix + term);
};
/**
 * Evaluates the mathematical expression in the input area.
 * Converts display tokens to JavaScript-compatible operators and functions.
 */
const handleCalculate = () => {
    const tokenize = (expression) => {
        let tokens = [];
        let cursor = 0;
        let buffer = '';
        while (cursor < expression.length) {
            let char = expression[cursor];
            // 1. Skip spaces (in case they are allowed in the future through user direct input)
            if (char === ' ') {
                cursor += 1;
                continue;
            }
            // 2. Handle numbers
            while (isDigit(char) || char === '.') {
                buffer += char;
                cursor += 1;
                char = expression[cursor];
            }
            if (buffer !== '') {
                tokens.push(createToken(buffer));
                buffer = '';
                continue;
            }
            // 3. Hand Letters
            while (char !== undefined && /[a-zA-Zπ]/.test(char)) {
                buffer += char;
                cursor += 1;
                char = expression[cursor];
            }
            if (buffer !== '') {
                tokens.push(createToken(buffer));
                buffer = '';
                continue;
            }
            // 4. Handle single non-letter character operators
            if (['+', '-', '×', '÷', '^', '!', '%', '(', ')', '√'].includes(char)) {
                tokens.push(createToken(char));
                cursor += 1;
                continue;
            }
            // 5. Unknown characters
            console.warn(`Unknown character at index ${cursor}: ${char}`);
            tokens.push(createToken(char));
            cursor += 1;
        }
        // 6. Identify unary minus
        tokens = tokens.map((token, index) => {
            if (token.value === '-') {
                const prev = tokens[index - 1];
                // It is a unary minus if it's the first token, or follows an operator or open paren
                if (!prev || prev.type === 'BinaryOperator' || prev.type === 'LeftParen') {
                    return { type: 'UnaryMinus', value: '-' };
                }
            }
            return token;
        });
        return tokens;
    };
    const parse = (tokens) => {
        const postfixQueue = [];
        const operatorStack = [];
        for (const token of tokens) {
            if (token.type === 'Number' || token.type === 'Constant' || token.type === 'PostfixUnary') {
                postfixQueue.push(token);
            }
            else if (token.type === 'PrefixUnary') {
                operatorStack.push(token);
            }
            else if (token.type === 'BinaryOperator' || token.type === 'UnaryMinus') {
                const o1 = token;
                const precedence1 = token.type === 'UnaryMinus' ? PRECEDENCE['UnaryMinus'] : PRECEDENCE[o1.value];
                const associativity1 = token.type === 'UnaryMinus' ? ASSOCIATIVITY['UnaryMinus'] : ASSOCIATIVITY[o1.value];
                while (operatorStack.length > 0) {
                    const o2 = operatorStack[operatorStack.length - 1];
                    if (o2.type !== 'LeftParen') {
                        const isFunction = o2.type === 'PrefixUnary';
                        const precedence2 = o2.type === 'UnaryMinus' ? PRECEDENCE['UnaryMinus'] : (PRECEDENCE[o2.value] || 0);
                        if (isFunction || precedence2 > precedence1 || (precedence2 === precedence1 && associativity1 === 'Left')) {
                            postfixQueue.push(operatorStack.pop());
                            continue;
                        }
                    }
                    break;
                }
                operatorStack.push(o1);
            }
            else if (token.type === 'LeftParen') {
                operatorStack.push(token);
            }
            else if (token.type === 'RightParen') {
                while (operatorStack.length > 0 && operatorStack[operatorStack.length - 1].type !== 'LeftParen') {
                    postfixQueue.push(operatorStack.pop());
                }
                if (operatorStack.length > 0 && operatorStack[operatorStack.length - 1].type === 'LeftParen') {
                    operatorStack.pop(); // Discard the left paren
                }
                if (operatorStack.length > 0 && operatorStack[operatorStack.length - 1].type === 'PrefixUnary') {
                    postfixQueue.push(operatorStack.pop());
                }
            }
        }
        while (operatorStack.length > 0) {
            postfixQueue.push(operatorStack.pop());
        }
        return postfixQueue;
    };
    const evaluate = (postfixTokens) => {
        // Factorial helper function
        const factorial = (n) => {
            if (n < 0)
                return NaN; // TODO: implement gamma function for negative integers
            if (n === 0 || n === 1)
                return 1;
            let res = 1;
            for (let i = 2; i <= n; i++) {
                res *= i;
            }
            return res;
        };
        const stack = [];
        // Angle converter for Trig Functions
        const convertAngle = (val) => {
            if (angleType === 'deg')
                return val * (Math.PI / 180);
            if (angleType === 'grad')
                return val * (Math.PI / 200);
            return val; // rad
        };
        for (const token of postfixTokens) {
            if (token.type === 'Number') {
                stack.push(parseFloat(token.value));
            }
            else if (token.type === 'Constant') {
                switch (token.value) {
                    case 'π':
                        stack.push(Math.PI);
                        break;
                    case 'e':
                        stack.push(Math.E);
                        break;
                }
            }
            else if (token.type === 'UnaryMinus') {
                const a = stack.pop();
                stack.push(-a);
            }
            else if (token.type === 'PostfixUnary') {
                const a = stack.pop();
                if (token.value === '!')
                    stack.push(factorial(Math.round(a)));
                if (token.value === '%')
                    stack.push(a / 100);
            }
            else if (token.type === 'PrefixUnary') {
                const a = stack.pop();
                switch (token.value) {
                    case '√':
                        stack.push(Math.sqrt(a));
                        break;
                    case 'abs':
                        stack.push(Math.abs(a));
                        break;
                    case 'ln':
                        stack.push(Math.log(a));
                        break;
                    case 'log':
                        stack.push(Math.log10(a));
                        break;
                    case 'sin':
                        stack.push(Math.sin(convertAngle(a)));
                        break;
                    case 'cos':
                        stack.push(Math.cos(convertAngle(a)));
                        break;
                    case 'tan':
                        stack.push(Math.tan(convertAngle(a)));
                        break;
                    case 'asin':
                        stack.push(Math.asin(a));
                        break;
                    case 'acos':
                        stack.push(Math.acos(a));
                        break;
                    case 'atan':
                        stack.push(Math.atan(a));
                        break;
                    case 'sinh':
                        stack.push(Math.sinh(a));
                        break;
                    case 'cosh':
                        stack.push(Math.cosh(a));
                        break;
                    case 'tanh':
                        stack.push(Math.tanh(a));
                        break;
                    case 'asinh':
                        stack.push(Math.asinh(a));
                        break;
                    case 'acosh':
                        stack.push(Math.acosh(a));
                        break;
                    case 'atanh':
                        stack.push(Math.atanh(a));
                        break;
                }
            }
            else if (token.type === 'BinaryOperator') {
                const b = stack.pop(); // Pop right operand first
                const a = stack.pop(); // Pop left operand second
                switch (token.value) {
                    case '+':
                        stack.push(a + b);
                        break;
                    case '-':
                        stack.push(a - b);
                        break;
                    case '×':
                        stack.push(a * b);
                        break;
                    case '÷':
                        stack.push(a / b);
                        break;
                    case '^':
                        stack.push(Math.pow(a, b));
                        break;
                    case 'mod':
                        stack.push(a % b);
                        break;
                    case 'P':
                        stack.push(factorial(Math.round(a)) / factorial(Math.round(a - b)));
                        break;
                    case 'C':
                        stack.push(factorial(Math.round(a)) / (factorial(Math.round(b)) * factorial(Math.round(a - b))));
                        break;
                }
            }
        }
        return stack[0];
    };
    let expression = getInput();
    if (!expression)
        return;
    expression = expression.replace(/,/g, ''); // remove commas
    let output = '';
    try {
        const tokens = tokenize(expression);
        const postfixQueue = parse(tokens);
        const result = evaluate(postfixQueue);
        if (result === Infinity) {
            output = "∞";
        }
        else if (result === -Infinity) {
            output = "-∞";
        }
        else if (isNaN(result)) {
            output = "Error";
        }
        else {
            // Sanitize floating point ghost errors (0.1 + 0.2)
            const rawOutput = parseFloat(result.toPrecision(15)).toString();
            // Format the final output with commas
            output = formatExpression(rawOutput);
            // Trigger the continuous calculation state
            isCalculated = true;
            lastResult = output;
        }
    }
    catch (error) {
        console.error("Error", error);
        output = "Error";
    }
    outputResult.innerText = output;
};
// --- Event Listeners ---
btnClear.addEventListener('click', handleClearClick);
btnBackspace.addEventListener('click', handleBackspaceClick);
btnMore.addEventListener('click', toggleFunctions);
btnZero.addEventListener('click', handleZeroClick);
btnDecimal.addEventListener('click', handleDecimalClick);
btnAngleType.addEventListener('click', handleAngleTypeClick);
btnFactorial.addEventListener('click', handleFactorialClick);
btnParenthesis.addEventListener('click', handleParenthesisClick);
btnPercentage.addEventListener('click', handlePercentageClick);
btnReciprocal.addEventListener('click', handleReciprocalClick);
btnSwitchSign.addEventListener('click', handleSwitchSignClick);
btnEquals.addEventListener('click', handleCalculate);
// Attach click event listeners to the number buttons
const numBtnMap = {
    'btn-one': '1',
    'btn-two': '2',
    'btn-three': '3',
    'btn-four': '4',
    'btn-five': '5',
    'btn-six': '6',
    'btn-seven': '7',
    'btn-eight': '8',
    'btn-nine': '9'
};
Object.keys(numBtnMap).forEach(id => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
        handleNumberClick(numBtnMap[id]);
    });
});
// Attach click event listeners to the operator buttons
const basicOperatorBtnMap = {
    'btn-plus': '+',
    'btn-minus': '-',
    'btn-times': '×',
    'btn-divide': '÷',
    'btn-power': '^'
};
Object.keys(basicOperatorBtnMap).forEach(id => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
        handleBasicOperatorClick(basicOperatorBtnMap[id]);
    });
});
// Attach click event listeners to the math function buttons
const mathFuncMap = {
    'btn-sin': 'sin(',
    'btn-cos': 'cos(',
    'btn-tan': 'tan(',
    'btn-ln': 'ln(',
    'btn-log': 'log(',
    'btn-sinh': 'sinh(',
    'btn-cosh': 'cosh(',
    'btn-tanh': 'tanh(',
    'btn-asin': 'asin(',
    'btn-acos': 'acos(',
    'btn-atan': 'atan(',
    'btn-asinh': 'asinh(',
    'btn-acosh': 'acosh(',
    'btn-atanh': 'atanh(',
    'btn-square-root': '√(',
    'btn-abs': 'abs('
};
Object.keys(mathFuncMap).forEach(id => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
        handleMathFunctionClick(mathFuncMap[id]);
    });
});
// Attach click event listeners to the constant buttons
const constantBtnMap = {
    'btn-pi': 'π',
    'btn-e': 'e'
};
Object.keys(constantBtnMap).forEach(id => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
        handleConstantClick(constantBtnMap[id]);
    });
});
// Attach click event listeners to the mod, nPr, and nCr buttons
const combinatoricsBtnMap = {
    'btn-mod': 'mod',
    'btn-npr': 'P',
    'btn-ncr': 'C'
};
Object.keys(combinatoricsBtnMap).forEach(id => {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => {
        handleCombinatoricsClick(combinatoricsBtnMap[id]);
    });
});
//# sourceMappingURL=script.js.map