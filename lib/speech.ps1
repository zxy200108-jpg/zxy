$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
    Add-Type -AssemblyName System.Speech
    $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled })
    if ($request.action -eq 'voices') {
        @($voices | ForEach-Object { @{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name } }) | ConvertTo-Json -Compress
    } else {
        $chinese = $voices | Where-Object { $_.VoiceInfo.Culture.Name -like 'zh-*' } | Select-Object -First 1
        if ($null -eq $chinese) { throw 'Windows 未安装中文语音。请在语言设置中添加中文语音。' }
        $synth.SelectVoice($chinese.VoiceInfo.Name)
        $synth.Rate = [int]$request.rate
        $synth.SetOutputToWaveFile([string]$request.output)
        $synth.Speak([string]$request.text)
        $synth.SetOutputToNull()
        @{ ok = $true; voice = $chinese.VoiceInfo.Name } | ConvertTo-Json -Compress
    }
    $synth.Dispose()
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
